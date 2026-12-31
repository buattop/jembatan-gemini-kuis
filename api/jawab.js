// ============================================================================
// SERVERLESS API JEMBATAN GROQ AI UNTUK APLIKASI LATIHAN SOAL PG
// Mendukung soal teks (openai/gpt-oss-120b) & soal bergambar (Llama 4 Vision)
// ============================================================================

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const TEXT_MODEL = 'openai/gpt-oss-120b';
// Cadangan 2 model Vision Groq: utama Llama 4 Scout, cadangan Llama 4 Maverick
const VISION_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-16e-instruct'
];
const MAX_IMAGES_PER_REQUEST = 3; // Batas resmi gambar per request di Groq Vision

/**
 * Mengurai teks balasan JSON dari AI secara aman (termasuk jika dibungkus ```json).
 */
function safeParseJsonObject(rawText) {
  if (!rawText || typeof rawText !== 'string') return {};
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }
    return {};
  }
}

/**
 * Mengecek apakah respons error Groq disebabkan oleh batas kuota / rate limit.
 */
function isRateLimitResponse(status, errorMessage = '') {
  if (status === 429) return true;
  const msg = String(errorMessage || '').toLowerCase();
  return (
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('quota') ||
    msg.includes('tokens per day') ||
    msg.includes('requests per day') ||
    msg.includes('requests per minute')
  );
}

/**
 * Mengirim satu kelompok soal (chunk) ke Groq API.
 */
async function solveChunkWithGroq(chunk, apiKey) {
  const hasImages = chunk.some((q) => Array.isArray(q.images) && q.images.length > 0);

  const systemPrompt =
    'Kamu adalah guru ahli untuk tingkat SD, SMP, SMA, dan pengetahuan umum. ' +
    'Jawab semua soal pilihan ganda dengan sangat teliti dan akurat (perhatikan gambar jika ada). ' +
    'Balas HANYA dengan objek JSON valid berformat {"ID_SOAL": "HURUF_JAWABAN"} ' +
    'di mana HURUF_JAWABAN adalah satu huruf kapital (A, B, C, D, atau E). ' +
    'Contoh: {"q-1": "B", "q-2": "C"}';

  let userContent;

  if (hasImages) {
    // Format multimodal (teks + gambar) untuk model Groq Vision
    userContent = [
      {
        type: 'text',
        text: 'Perhatikan gambar dan teks soal pilihan ganda berikut dengan teliti, lalu kembalikan HANYA JSON {"ID": "HURUF"}:'
      }
    ];

    for (const q of chunk) {
      const opsi = (q.options || []).map((o) => `${o.label}. ${o.text}`).join('\n');
      userContent.push({
        type: 'text',
        text: `\n\nID: ${q.id}\nSoal: ${q.text}\n${opsi}`
      });

      if (Array.isArray(q.images)) {
        for (const imgUrl of q.images) {
          if (typeof imgUrl === 'string' && imgUrl.startsWith('data:image/')) {
            userContent.push({
              type: 'image_url',
              image_url: { url: imgUrl }
            });
          }
        }
      }
    }
  } else {
    // Format teks murni untuk OpenAI GPT-OSS 120B (super cepat & akurat)
    userContent =
      'Jawab semua soal pilihan ganda berikut dan kembalikan HANYA JSON {"ID": "HURUF"}:\n\n' +
      chunk
        .map((q) => {
          const opsi = (q.options || []).map((o) => `${o.label}. ${o.text}`).join('\n');
          return `ID: ${q.id}\nSoal: ${q.text}\n${opsi}`;
        })
        .join('\n\n');
  }

  // Jika soal bergambar, coba daftar model Vision secara berurutan (fallback otomatis)
  const modelsToTry = hasImages ? VISION_MODELS : [TEXT_MODEL];
  let sawVisionRateLimit = false;
  let lastErrorMessage = 'Gagal menghubungi Groq API.';

  for (const model of modelsToTry) {
    const payload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.1
    };

    // Parameter reasoning_effort hanya untuk model teks reasoning (openai/gpt-oss-120b)
    if (!hasImages) {
      payload.reasoning_effort = 'low';
    }

    const response = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      const content = data?.choices?.[0]?.message?.content || '{}';
      return safeParseJsonObject(content);
    }

    const errMsg = data?.error?.message || `Groq API merespons status ${response.status}.`;
    lastErrorMessage = errMsg;

    if (hasImages && isRateLimitResponse(response.status, errMsg)) {
      sawVisionRateLimit = true;
      continue; // Coba model Vision cadangan berikutnya
    }

    // Jika masih ada model cadangan lain di daftar Vision, lanjut coba
    if (hasImages) {
      continue;
    }

    throw new Error(errMsg);
  }

  if (hasImages && sawVisionRateLimit) {
    const limitErr = new Error(
      'Kuota AI baca gambar sedang habis/penuh. Silakan pilih kunci jawaban soal bergambar ini secara manual ya. (Fitur AI jawab soal teks massal tetap bisa digunakan normal).'
    );
    limitErr.code = 'VISION_LIMIT';
    limitErr.statusCode = 429;
    throw limitErr;
  }

  throw new Error(lastErrorMessage);
}

  const payload = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ],
    response_format: { type: 'json_object' },
    temperature: 0.1,
    reasoning_effort: 'low'
  };

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || `Groq API merespons status ${response.status}.`);
  }

  const content = data?.choices?.[0]?.message?.content || '{}';
  return safeParseJsonObject(content);
}

module.exports = async function handler(req, res) {
  // Izinkan akses dari GitHub Pages (CORS)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Gunakan metode POST.' });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GROQ_API_KEY belum dipasang di Vercel.' });
  }

  try {
    const { questions } = req.body || {};
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'Daftar soal kosong.' });
    }

    // Bagi otomatis jika jumlah gambar melebihi batas 3 gambar per request
    const chunks = [];
    let currentChunk = [];
    let currentImageCount = 0;

    for (const q of questions) {
      const validImages = Array.isArray(q.images)
        ? q.images.filter((u) => typeof u === 'string' && u.startsWith('data:image/')).slice(0, MAX_IMAGES_PER_REQUEST)
        : [];
      const sanitizedQ = { ...q, images: validImages };

      if (
        currentChunk.length > 0 &&
        currentImageCount + validImages.length > MAX_IMAGES_PER_REQUEST
      ) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentImageCount = 0;
      }

      currentChunk.push(sanitizedQ);
      currentImageCount += validImages.length;
    }

    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    const mergedAnswers = {};
    for (const chunk of chunks) {
      const chunkAnswers = await solveChunkWithGroq(chunk, apiKey);
      Object.assign(mergedAnswers, chunkAnswers);
    }

    return res.status(200).json({ answers: mergedAnswers });
  } catch (err) {
    if (err?.code === 'VISION_LIMIT' || err?.statusCode === 429) {
      return res.status(429).json({
        code: 'VISION_LIMIT',
        error:
          err.message ||
          'Kuota AI baca gambar sedang habis/penuh. Silakan isi soal bergambar secara manual.'
      });
    }

    return res.status(500).json({
      error: err.message || 'Terjadi kesalahan pada server jembatan AI.'
    });
  }
}
