export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Gunakan metode POST' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY belum dipasang di Vercel.' });
  }

  try {
    const { questions } = req.body;
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Daftar soal kosong.' });
    }

    const parts = [
      {
        text: `Kamu adalah guru ahli. Jawab semua soal pilihan ganda berikut dengan akurat (perhatikan juga gambar jika ada).
Balas HANYA dalam format JSON objek dengan pasangan "ID": "HURUF_JAWABAN" (huruf kapital A, B, C, D, atau E).
Contoh format balasan: {"q-1": "B", "q-2": "C"}`
      }
    ];

    for (const q of questions) {
      parts.push({ text: `\n\nID: ${q.id}\nSoal: ${q.text}` });

      if (Array.isArray(q.images) && q.images.length > 0) {
        for (const imgUrl of q.images) {
          const match = typeof imgUrl === 'string' && imgUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (match) {
            parts.push({
              inlineData: {
                mimeType: match[1],
                data: match[2]
              }
            });
          }
        }
      }

      const opsi = (q.options || []).map((o) => `${o.label}. ${o.text}`).join('\n');
      parts.push({ text: `\n${opsi}` });
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1
          }
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'Gagal menghubungi Gemini API.'
      });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const answers = JSON.parse(rawText);

    return res.status(200).json({ answers });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan server.' });
  }
}
