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

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GROQ_API_KEY belum dipasang di Vercel.' });
  }

  try {
    const { questions } = req.body;
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Daftar soal kosong.' });
    }

    const hasImages = questions.some(
      (q) => Array.isArray(q.images) && q.images.length > 0
    );

    const model = hasImages
      ? 'meta-llama/llama-4-scout-17b-16e-instruct'
      : 'llama-3.3-70b-versatile';

    const contentParts = [
      {
        type: 'text',
        text: `Kamu adalah guru ahli. Jawab semua soal pilihan ganda berikut dengan akurat (perhatikan juga gambar jika ada).
Balas HANYA dalam format JSON objek dengan pasangan "ID": "HURUF_JAWABAN" (huruf kapital A, B, C, D, atau E).
Contoh format balasan: {"q-1": "B", "q-2": "C"}`
      }
    ];

    for (const q of questions) {
      const opsi = (q.options || [])
        .map((o) => `${o.label}. ${o.text}`)
        .join('\n');

      contentParts.push({
        type: 'text',
        text: `\n\nID: ${q.id}\nSoal: ${q.text}\n${opsi}`
      });

      if (Array.isArray(q.images) && q.images.length > 0) {
        for (const imgUrl of q.images) {
          if (typeof imgUrl === 'string' && imgUrl.startsWith('data:image/')) {
            contentParts.push({
              type: 'image_url',
              image_url: { url: imgUrl }
            });
          }
        }
      }
    }

    const messages = hasImages
      ? [{ role: 'user', content: contentParts }]
      : [
          {
            role: 'user',
            content: contentParts.map((p) => p.text).join('')
          }
        ];

    const response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          response_format: { type: 'json_object' },
          temperature: 0.1
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'Gagal menghubungi Groq API.'
      });
    }

    const rawText = data?.choices?.[0]?.message?.content || '{}';
    const answers = JSON.parse(rawText);

    return res.status(200).json({ answers });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan server.' });
  }
}
