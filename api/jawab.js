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

  try {
    const {
      mode = 'batch', // 'batch' | 'single' | 'explain'
      questions = [],
      question = null,
      image = null,
      readingContext = ''
    } = req.body || {};

    // Pengaman otomatis: potong teks bacaan jika lebih dari 12.000 karakter agar aman dari limit token
    const safeReadingContext =
      typeof readingContext === 'string' && readingContext.trim().length > 0
        ? readingContext.trim().slice(0, 12000)
        : '';

    const contextInstruction = safeReadingContext
      ? `\n\n=== BAHAN BACAAN / CERITA / CATATAN DARI DOKUMEN ===\n${safeReadingContext}\n=== AKHIR BAHAN BACAAN ===\nInstruksi penting: Jika soal merujuk pada bacaan, cerita, tokoh, atau angka di atas, jawablah 100% berdasarkan bahan bacaan tersebut. Jika soal tidak berhubungan dengan bahan bacaan di atas, gunakan pengetahuan umum yang benar.`
      : '';

    // 1. MODE PENJELASAN SINGKAT (On-Demand)
    if (mode === 'explain') {
      if (!question) {
        return res.status(400).json({ error: 'Data soal tidak ditemukan.' });
      }

      const prompt = `Berikan penjelasan singkat, jelas, dan mudah dipahami siswa sekolah (maksimal 2-4 kalimat) mengapa jawaban yang benar untuk soal berikut adalah opsi tersebut. Jika soal matematika/hitungan, tuliskan langkah hitung singkatnya.${contextInstruction}

Soal: ${question.text || question.soal || ''}
Pilihan:
A. ${question.options?.A || question.a || ''}
B. ${question.options?.B || question.b || ''}
C. ${question.options?.C || question.c || ''}
D. ${question.options?.D || question.d || ''}
Kunci Jawaban: ${question.answer || question.jawaban || ''}`;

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
              content:
                'Kamu adalah guru les privat yang ramah dan ringkas. Jelaskan alasan jawaban benar secara langsung tanpa basa-basi dalam bahasa Indonesia.'
            },
            { role: 'user', content: prompt }
          ],
          temperature: 0.2,
          max_tokens: 300
        })
      });

      const data = await groqRes.json();
      if (!groqRes.ok) {
        return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq API.' });
      }

      const explanation = data.choices?.[0]?.message?.content?.trim() || 'Penjelasan tidak tersedia.';
      return res.status(200).json({ explanation });
    }

    // 2. MODE JAWAB SATUAN (Termasuk Soal Bergambar)
    if (mode === 'single') {
      if (!question) {
        return res.status(400).json({ error: 'Data soal tidak ditemukan.' });
      }

      const textPrompt = `Tentukan satu huruf jawaban yang paling benar (A, B, C, atau D) untuk soal berikut. Balas HANYA dengan 1 huruf kapital (A/B/C/D) tanpa penjelasan tambahan.${contextInstruction}

Soal: ${question.text || question.soal || ''}
A. ${question.options?.A || question.a || ''}
B. ${question.options?.B || question.b || ''}
C. ${question.options?.C || question.c || ''}
D. ${question.options?.D || question.d || ''}`;

      const userContent = image
        ? [
            { type: 'text', text: textPrompt },
            { type: 'image_url', image_url: { url: image } }
          ]
        : textPrompt;

      const model = image
        ? 'meta-llama/llama-4-scout-17b-16e-instruct'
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
              content: 'Kamu adalah asisten pembuat kunci jawaban akurat. Balas HANYA dengan satu huruf: A, B, C, atau D.'
            },
            { role: 'user', content: userContent }
          ],
          temperature: 0.1,
          max_tokens: 10
        })
      });

      const data = await groqRes.json();
      if (!groqRes.ok) {
        return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq API.' });
      }

      const rawAnswer = data.choices?.[0]?.message?.content?.trim().toUpperCase() || '';
      const match = rawAnswer.match(/[ABCD]/);
      return res.status(200).json({ answer: match ? match[0] : '' });
    }

    // 3. MODE JAWAB MASSAL (Batch)
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Daftar soal kosong.' });
    }

    const formattedQuestions = questions
      .map((q, idx) => {
        const num = q.number || q.id || idx + 1;
        return `${num}. ${q.text || q.soal || ''}
A. ${q.options?.A || q.a || ''}
B. ${q.options?.B || q.b || ''}
C. ${q.options?.C || q.c || ''}
D. ${q.options?.D || q.d || ''}`;
      })
      .join('\n\n');

    const batchPrompt = `Jawab semua soal pilihan ganda berikut. Kembalikan hasil HANYA dalam format JSON valid berupa objek dengan key nomor soal dan value huruf jawaban (A/B/C/D), contoh: {"1":"A","2":"C"}. Jangan tambahkan teks lain di luar JSON.${contextInstruction}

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

    const data = await groqRes.json();
    if (!groqRes.ok) {
      return res.status(groqRes.status).json({ error: data.error?.message || 'Gagal memanggil Groq API.' });
    }

    const content = data.choices?.[0]?.message?.content || '{}';
    const answers = JSON.parse(content);

    return res.status(200).json({ answers });
  } catch (err) {
    return res.status(500).json({ error: 'Terjadi kesalahan server: ' + err.message });
  }
}
