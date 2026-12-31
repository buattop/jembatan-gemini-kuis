export default async function handler(req, res) {
  // Pengaturan CORS agar GitHub Pages bisa mengakses Vercel
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method tidak diizinkan. Gunakan POST.' });
  }

  const GROQ_API_KEY = process.env.GROQ_API_KEY;
  if (!GROQ_API_KEY) {
    return res.status(500).json({ error: 'GROQ_API_KEY belum diatur di Environment Variables Vercel.' });
  }

  // Helper untuk membaca format options dari index.html: [{ label: 'A', text: '...' }]
  const formatOptions = (options) => {
    if (Array.isArray(options)) {
      return options.map((o) => `${o.label}. ${o.text}`).join('\n');
    }
    if (options && typeof options === 'object') {
      return Object.entries(options)
        .map(([k, v]) => `${k}. ${v}`)
        .join('\n');
    }
    return '';
  };

  try {
    const {
      mode = 'batch',
      questions = [],
      question = null,
      readingContext = ''
    } = req.body || {};

    // Pengaman otomatis: potong teks bacaan jika lebih dari 12.000 karakter
    const safeReadingContext =
      typeof readingContext === 'string' && readingContext.trim().length > 0
        ? readingContext.trim().slice(0, 12000)
        : '';

    const contextInstruction = safeReadingContext
      ? `\n\n=== BAHAN BACAAN / CERITA / CATATAN DARI DOKUMEN ===\n${safeReadingContext}\n=== AKHIR BAHAN BACAAN ===\nInstruksi penting: Jika soal merujuk pada bacaan, cerita, tokoh, atau angka di atas, jawablah 100% berdasarkan bahan bacaan tersebut. Jika soal tidak berhubungan dengan bahan bacaan di atas, gunakan pengetahuan umum yang benar.`
      : '';

    // =========================================================================
    // 1. MODE PENJELASAN SINGKAT (On-Demand per 1 soal, mikir murni dari nol)
    // =========================================================================
    if (mode === 'explain') {
      if (!question) {
        return res.status(400).json({ error: 'Data soal tidak ditemukan.' });
      }

      const hasImages = Array.isArray(question.images) && question.images.length > 0;

      const textPrompt = `Tentukan sendiri jawaban yang paling benar (A, B, C, D, atau E) untuk soal berikut, lalu berikan penjelasan singkat, jelas, dan mudah dipahami siswa sekolah (maksimal 2-4 kalimat). Jika soal matematika/hitungan, tuliskan langkah hitung singkatnya.

ATURAN FORMAT WAJIB:
- Awali persis dengan: Jawaban [HURUF]; [langsung isi penjelasan]
- JANGAN pakai titik dua (:) setelah kata Jawaban.
- JANGAN ulangi teks pilihan jawaban setelah huruf.
- Contoh benar: Jawaban B; Selat Sunda memisahkan Pulau Jawa dan Pulau Sumatra.${contextInstruction}

Soal: ${question.text || ''}
Pilihan:
${formatOptions(question.options)}`;

      const userContent = hasImages
        ? [
            { type: 'text', text: textPrompt },
            ...question.images.slice(0, 3).map((url) => ({
              type: 'image_url',
              image_url: { url }
            }))
          ]
        : textPrompt;

      const model = hasImages
        ? 'qwen/qwen3.8-27b'
        : 'openai/gpt-oss-120b';

      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${GROQ_API_KEY}`
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                'Kamu adalah guru les privat yang ramah, akurat, dan ringkas. Selalu mulai jawaban persis dengan format "Jawaban [A/B/C/D/E]; " tanpa titik dua setelah kata Jawaban, lalu langsung tulis penjelasannya dalam bahasa Indonesia.'
            },
            { role: 'user', content: userContent }
          ],
          temperature: 0.2,
          max_tokens: 350
        })
      });

      const data = await groqRes.json().catch(() => ({}));
      if (groqRes.status === 429 && hasImages) {
        return res.status(429).json({ code: 'VISION_LIMIT', error: 'Kuota AI baca gambar sedang penuh.' });
      }
      if (!groqRes.ok) {
        return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq API.' });
      }

      const explanation = data.choices?.[0]?.message?.content?.trim() || 'Penjelasan tidak tersedia.';
      return res.status(200).json({ explanation });
    }

    // =========================================================================
    // 2. MODE JAWAB SATUAN BERGAMBAR (Vision) & JAWAB MASSAL TEKS (Batch)
    // =========================================================================
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Daftar soal kosong.' });
    }

    // Cek apakah ini permintaan soal bergambar (dari tombol "Jawab AI" satuan)
    const firstQ = questions[0];
    const isSingleVision =
      questions.length === 1 && Array.isArray(firstQ.images) && firstQ.images.length > 0;

    if (isSingleVision) {
      const textPrompt = `Perhatikan gambar dan soal berikut, lalu tentukan satu huruf jawaban yang paling benar (A, B, C, D, atau E). Balas HANYA dengan 1 huruf kapital tanpa penjelasan tambahan.${contextInstruction}

Soal: ${firstQ.text || ''}
${formatOptions(firstQ.options)}`;

      const userContent = [
        { type: 'text', text: textPrompt },
        ...firstQ.images.slice(0, 3).map((url) => ({
          type: 'image_url',
          image_url: { url }
        }))
      ];

      const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${GROQ_API_KEY}`
        },
        body: JSON.stringify({
          model: 'qwen/qwen3.8-27b',
          messages: [
            {
              role: 'system',
              content: 'Kamu adalah asisten pembuat kunci jawaban akurat. Balas HANYA dengan satu huruf: A, B, C, D, atau E.'
            },
            { role: 'user', content: userContent }
          ],
          temperature: 0.1,
          max_tokens: 10
        })
      });

      const data = await groqRes.json().catch(() => ({}));
      if (groqRes.status === 429) {
        return res.status(429).json({ code: 'VISION_LIMIT', error: 'Kuota AI baca gambar sedang penuh.' });
      }
      if (!groqRes.ok) {
        return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq Vision.' });
      }

      const rawAnswer = data.choices?.[0]?.message?.content?.trim().toUpperCase() || '';
      const match = rawAnswer.match(/[ABCDE]/);
      const answers = {};
      if (match) {
        answers[firstQ.id] = match[0];
      }
      return res.status(200).json({ answers });
    }

    // MODE JAWAB MASSAL (Teks) — pakai nomor urut ke AI lalu dipetakan balik ke q.id agar 100% anti-typo
    const formattedQuestions = questions
      .map((q, idx) => `${idx + 1}. ${q.text || ''}\n${formatOptions(q.options)}`)
      .join('\n\n');

    const batchPrompt = `Jawab semua soal pilihan ganda berikut. Kembalikan hasil HANYA dalam format JSON valid berupa objek dengan key nomor soal ("1", "2", dst) dan value 1 huruf jawaban kapital (A/B/C/D/E), contoh: {"1":"A","2":"C"}. Jangan tambahkan teks lain di luar JSON.${contextInstruction}

DAFTAR SOAL:
${formattedQuestions}`;

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [
          {
            role: 'system',
            content: 'Kamu adalah asisten pembuat kunci jawaban sekolah yang sangat presisi. Balas HANYA dengan JSON valid.'
          },
          { role: 'user', content: batchPrompt }
        ],
        temperature: 0.1,
        response_format: { type: 'json_object' }
      })
    });

    const data = await groqRes.json().catch(() => ({}));
    if (!groqRes.ok) {
      return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq API.' });
    }

    const content = data.choices?.[0]?.message?.content || '{}';
    const parsedByNumber = JSON.parse(content);

    // Petakan balik nomor urut ("1", "2", ...) menjadi ID asli soal (q.id) sesuai yang dibaca index.html
    const answers = {};
    questions.forEach((q, idx) => {
      const rawAns = parsedByNumber[String(idx + 1)] || parsedByNumber[q.id];
      if (typeof rawAns === 'string') {
        const match = rawAns.trim().toUpperCase().match(/[ABCDE]/);
        if (match) {
          answers[q.id] = match[0];
        }
      }
    });

    return res.status(200).json({ answers });
  } catch (err) {
    return res.status(500).json({ error: 'Terjadi kesalahan server: ' + err.message });
  }
}
