import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

interface NormalizedOption {
  OptionLabel: string;
  OptionText: string;
  OptionImageURL: string;
  PairText: string;
  IsCorrect: boolean;
}

interface NormalizedQuestion {
  Number: number;
  QuestionType: "PG" | "PGK" | "MENJODOHKAN" | "BENAR_SALAH" | "ESSAY";
  Weight: number;
  Difficulty: "Mudah" | "Sedang" | "Sulit";
  QuestionText: string;
  QuestionImageURL: string;
  Options: NormalizedOption[];
  AnswerKeyRaw: string;
  Discussion: string;
  ScoringMode: string;
  errors: string[];
  isValid: boolean;
}

function cleanImageMarker(text: string, currentImgUrl: string): { text: string; imgUrl: string } {
  let outText = String(text || "");
  let imgUrl = String(currentImgUrl || "").trim();
  const match = outText.match(/\[GAMBAR\s*:\s*(https?:\/\/[^\]\s]+)\]/i);
  if (match && !imgUrl) {
    imgUrl = match[1].trim();
  }
  outText = outText.replace(/\[GAMBAR\s*:\s*https?:\/\/[^\]\s]+\]/gi, "").trim();
  return { text: outText, imgUrl };
}

function normalizeQuestionType(raw: unknown): NormalizedQuestion["QuestionType"] {
  const up = String(raw || "PG").trim().toUpperCase();
  if (up === "PG" || up === "PILIHAN GANDA" || up === "PILIHAN_GANDA") return "PG";
  if (up === "PGK" || up === "PILIHAN GANDA KOMPLEKS" || up === "MULTIPLE_ANSWER") return "PGK";
  if (up === "MENJODOHKAN" || up === "MATCHING") return "MENJODOHKAN";
  if (up === "BENAR_SALAH" || up === "BENAR/SALAH" || up === "BS" || up === "TRUE_FALSE") return "BENAR_SALAH";
  if (up === "ESSAY" || up === "ESAI" || up === "URAIAN" || up === "ISIAN") return "ESSAY";
  return "PG";
}

function normalizeDifficulty(raw: unknown): "Mudah" | "Sedang" | "Sulit" {
  const lo = String(raw || "").trim().toLowerCase();
  if (lo.includes("mudah") || lo === "easy") return "Mudah";
  if (lo.includes("sulit") || lo.includes("sukar") || lo === "hard") return "Sulit";
  return "Sedang";
}

function normalizeQuestions(rawItems: unknown[]): NormalizedQuestion[] {
  return rawItems.map((rawItem, idx) => {
    const r = (rawItem && typeof rawItem === "object" ? rawItem : {}) as Record<string, unknown>;
    const qType = normalizeQuestionType(r.QuestionType);
    const weightNum = Number(r.Weight);
    const weight = Number.isFinite(weightNum) && weightNum > 0 ? weightNum : 1;
    const difficulty = normalizeDifficulty(r.Difficulty);
    const numVal = parseInt(String(r.Number ?? idx + 1), 10);
    const qNum = Number.isFinite(numVal) && numVal > 0 ? numVal : idx + 1;

    const qCleaned = cleanImageMarker(String(r.QuestionText || ""), String(r.QuestionImageURL || ""));
    const questionText = qCleaned.text;
    const questionImageURL = qCleaned.imgUrl;
    const discussion = String(r.Discussion || "").trim();
    let answerKeyRaw = String(r.AnswerKeyRaw || "").trim().toUpperCase();

    const rawOpts = Array.isArray(r.Options) ? r.Options : [];
    const options: NormalizedOption[] = [];
    const errors: string[] = [];

    if (!questionText) {
      errors.push("Teks soal kosong.");
    }

    if (qType === "ESSAY") {
      answerKeyRaw = "KOREKSI_MANUAL";
    } else if (qType === "MENJODOHKAN") {
      rawOpts.forEach((opt, optIdx) => {
        const o = (opt && typeof opt === "object" ? opt : {}) as Record<string, unknown>;
        const cleanedOpt = cleanImageMarker(String(o.OptionText || ""), String(o.OptionImageURL || ""));
        const pairText = String(o.PairText || "").trim();
        if (cleanedOpt.text || pairText) {
          options.push({
            OptionLabel: String(optIdx + 1),
            OptionText: cleanedOpt.text,
            OptionImageURL: cleanedOpt.imgUrl,
            PairText: pairText,
            IsCorrect: true,
          });
        }
      });
      answerKeyRaw = "";
      if (options.length < 2) errors.push("Menjodohkan minimal memiliki 2 pasangan.");
      if (options.some((o) => !o.OptionText || !o.PairText)) {
        errors.push("Ada pasangan menjodohkan yang sisi kiri atau kanannya kosong.");
      }
    } else if (qType === "BENAR_SALAH") {
      rawOpts.forEach((opt, optIdx) => {
        const o = (opt && typeof opt === "object" ? opt : {}) as Record<string, unknown>;
        const cleanedOpt = cleanImageMarker(String(o.OptionText || ""), String(o.OptionImageURL || ""));
        const rawPair = String(o.PairText || (o.IsCorrect === false ? "SALAH" : "BENAR")).trim().toUpperCase();
        const normPair = ["SALAH", "S", "FALSE"].includes(rawPair) ? "SALAH" : "BENAR";
        if (cleanedOpt.text) {
          options.push({
            OptionLabel: String(optIdx + 1),
            OptionText: cleanedOpt.text,
            OptionImageURL: cleanedOpt.imgUrl,
            PairText: normPair,
            IsCorrect: normPair === "BENAR",
          });
        }
      });
      answerKeyRaw = "";
      if (options.length < 1) errors.push("Benar/Salah minimal memiliki 1 pernyataan.");
    } else {
      // PG or PGK
      rawOpts.slice(0, 6).forEach((opt, optIdx) => {
        const o = (opt && typeof opt === "object" ? opt : {}) as Record<string, unknown>;
        const rawLbl = String(o.OptionLabel || "").trim().toUpperCase().replace(/[^A-F]/g, "");
        const label = rawLbl || String.fromCharCode(65 + optIdx);
        const cleanedOpt = cleanImageMarker(String(o.OptionText || ""), String(o.OptionImageURL || ""));
        options.push({
          OptionLabel: label,
          OptionText: cleanedOpt.text,
          OptionImageURL: cleanedOpt.imgUrl,
          PairText: "",
          IsCorrect: Boolean(o.IsCorrect),
        });
      });

      if (qType === "PG") {
        // Ensure exactly one IsCorrect matches AnswerKeyRaw
        const keyChar = answerKeyRaw.replace(/[^A-F]/g, "").charAt(0);
        let correctLabel = "";
        if (keyChar && options.some((o) => o.OptionLabel === keyChar)) {
          correctLabel = keyChar;
        } else {
          const firstCorrect = options.find((o) => o.IsCorrect);
          if (firstCorrect) correctLabel = firstCorrect.OptionLabel;
        }
        options.forEach((o) => {
          o.IsCorrect = Boolean(correctLabel && o.OptionLabel === correctLabel);
        });
        answerKeyRaw = correctLabel;
        if (options.length < 4) errors.push("PG minimal 4 opsi.");
        if (!correctLabel) errors.push("Kunci PG belum valid.");
      } else {
        // PGK
        let keys = answerKeyRaw
          .split(/[\s,;]+/)
          .map((k) => k.replace(/[^A-F]/g, ""))
          .filter(Boolean);
        if (keys.length === 0) {
          keys = options.filter((o) => o.IsCorrect).map((o) => o.OptionLabel);
        }
        const keySet = new Set(keys);
        options.forEach((o) => {
          o.IsCorrect = keySet.has(o.OptionLabel);
        });
        const matchedLabels = options.filter((o) => o.IsCorrect).map((o) => o.OptionLabel);
        answerKeyRaw = matchedLabels.join(", ");
        if (options.length < 2) errors.push("PGK minimal 2 opsi.");
        if (matchedLabels.length === 0) errors.push("Kunci PGK belum ditentukan.");
      }
    }

    return {
      Number: qNum,
      QuestionType: qType,
      Weight: weight,
      Difficulty: difficulty,
      QuestionText: questionText,
      QuestionImageURL: questionImageURL,
      Options: options,
      AnswerKeyRaw: answerKeyRaw,
      Discussion: discussion,
      ScoringMode: "PARTIAL",
      errors,
      isValid: errors.length === 0,
    };
  });
}

function buildPrompt(params: {
  mode: "PARSE" | "GENERATE";
  questionCount: number;
  questionTypePreference: string;
  difficultyPreference: string;
  extraPrompt: string;
  fileName: string;
}): string {
  const { mode, questionCount, questionTypePreference, difficultyPreference, extraPrompt, fileName } = params;

  const typeRule =
    questionTypePreference === "AUTO"
      ? "Gunakan jenis soal yang paling sesuai (PG, PGK, MENJODOHKAN, BENAR_SALAH, atau ESSAY)."
      : `Semua soal WAJIB bertipe "${questionTypePreference}".`;

  const diffRule =
    difficultyPreference === "AUTO"
      ? 'Tentukan tingkat kesulitan tiap soal secara proporsional ("Mudah", "Sedang", atau "Sulit").'
      : `Atur Difficulty semua soal menjadi "${difficultyPreference}".`;

  const taskInstruction =
    mode === "GENERATE"
      ? `TUGAS UTAMA (GENERATE SOAL BARU DARI MATERI):
Berdasarkan materi/bacaan di dalam dokumen "${fileName}", buatkan TEPAT ${questionCount} butir soal ujian baru yang bermutu, jelas, dan sesuai isi materi.
- ${typeRule}
- ${diffRule}
- Gunakan bahasa Indonesia yang baik dan sesuai jenjang siswa (kecuali jika materi berbahasa Inggris/Arab/Daerah, ikuti bahasa mata pelajarannya).
- Jangan membuat soal duplikat.`
      : `TUGAS UTAMA (KONVERSI & RAPIKAN SOAL DARI DOKUMEN):
Ekstrak dan konversikan SELURUH soal yang terdapat di dalam dokumen "${fileName}" ke dalam format JSON CBT Pro.
- Pertahankan maksud dan isi soal aslinya tanpa mengarang soal di luar dokumen.
- ${questionTypePreference === "AUTO" ? "Deteksi jenis tiap soal secara otomatis (PG, PGK, MENJODOHKAN, BENAR_SALAH, atau ESSAY)." : `Konversikan/sesuaikan seluruh soal menjadi bertipe "${questionTypePreference}".`}
- ${difficultyPreference === "AUTO" ? 'Isi Difficulty tiap soal ("Mudah", "Sedang", atau "Sulit").' : `Isi Difficulty menjadi "${difficultyPreference}".`}
- Jika dokumen mencantumkan kunci jawaban (di soal, ditandai bold/bintang, atau di halaman akhir), gunakan kunci tersebut dengan tepat. Jika dokumen belum mencantumkan kunci, tentukan kunci jawaban yang paling benar dan tuliskan alasan singkatnya di Discussion.`;

  return `Anda adalah asisten penyusun soal CBT (Computer-Based Test) sekolah di Indonesia.
${taskInstruction}
${extraPrompt ? `\nINSTRUKSI TAMBAHAN DARI GURU:\n${extraPrompt}\n` : ""}
ATURAN FORMAT OUTPUT JSON (WAJIB DIPATUHI):
Kembalikan HANYA objek JSON valid berbentuk:
{
  "questions": [
    {
      "Number": 1,
      "QuestionType": "PG",
      "Weight": 1,
      "Difficulty": "Sedang",
      "QuestionText": "Teks pertanyaan...",
      "QuestionImageURL": "",
      "Options": [
        { "OptionLabel": "A", "OptionText": "Teks opsi A", "OptionImageURL": "", "PairText": "", "IsCorrect": false },
        { "OptionLabel": "B", "OptionText": "Teks opsi B", "OptionImageURL": "", "PairText": "", "IsCorrect": true }
      ],
      "AnswerKeyRaw": "B",
      "Discussion": "Pembahasan singkat..."
    }
  ]
}

KETENTUAN PENTING SETIAP TIPE SOAL:
1. "PG" (Pilihan Ganda): minimal 4 opsi ("A", "B", "C", "D", opsional "E"). Tepat 1 opsi memiliki "IsCorrect": true. "AnswerKeyRaw" berisi huruf kunci tunggal (misal "B"). Jangan masukkan huruf "A.", "B." ke dalam "OptionText".
2. "PGK" (Pilihan Ganda Kompleks): 4-5 opsi ("A"-"E"). Satu atau lebih opsi benar memiliki "IsCorrect": true. "AnswerKeyRaw" berisi huruf dipisah koma (misal "A, C").
3. "MENJODOHKAN": minimal 2 item. "OptionLabel" bernomor "1", "2", ...; "OptionText" = pernyataan/kolom kiri; "PairText" = pasangan jawaban kolom kanan; "IsCorrect": true; "AnswerKeyRaw": "".
4. "BENAR_SALAH": minimal 1 pernyataan. "OptionLabel" bernomor "1", "2", ...; "OptionText" = pernyataan; "PairText" WAJIB "BENAR" atau "SALAH"; "IsCorrect": true jika BENAR, false jika SALAH; "AnswerKeyRaw": "".
5. "ESSAY": "Options": [], "AnswerKeyRaw": "KOREKSI_MANUAL", dan isi "Discussion" dengan kunci/pedoman penilaian ringkas.
6. Rumus matematika/pecahan/akar: tulis dalam format LaTeX inline \\( ... \\) (contoh: \\(\\frac{1}{2}\\), \\(x^2 + 3\\)).
7. Gambar: jika dalam teks sumber terdapat penanda [GAMBAR: https://...], masukkan URL tersebut ke "QuestionImageURL" (atau "OptionImageURL" jika gambar berada pada opsi jawaban) dan hapus tag [GAMBAR: ...] dari teksnya. Jika tidak ada, isi "".
8. Jika beberapa soal merujuk pada teks bacaan/wacana yang sama, sertakan ringkasan atau kutipan bacaan yang diperlukan ke dalam "QuestionText" masing-masing soal agar soal tetap utuh saat diacak.`;
}

function parseGeminiJsonText(rawText: string): { questions?: unknown[] } {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned);
  if (Array.isArray(parsed)) return { questions: parsed };
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).questions)) {
    return parsed as { questions: unknown[] };
  }
  throw new Error("Format JSON dari AI tidak memiliki daftar questions.");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ success: false, message: "Metode harus POST." }, 405);
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const token = String(body.token || "").trim();
    const mode = String(body.mode || "PARSE").toUpperCase() === "GENERATE" ? "GENERATE" : "PARSE";
    const fileType = String(body.fileType || "text").toLowerCase();
    const fileName = String(body.fileName || "dokumen").trim();
    const pdfBase64 = String(body.pdfBase64 || "").replace(/^data:.*;base64,/, "").trim();
    const extractedText = String(body.extractedText || "").trim();
    const questionCountRaw = parseInt(String(body.questionCount || "10"), 10);
    const questionCount = Math.min(35, Math.max(1, Number.isFinite(questionCountRaw) ? questionCountRaw : 10));
    const questionTypePreference = String(body.questionTypePreference || "AUTO").toUpperCase();
    const difficultyPreference = String(body.difficultyPreference || "AUTO");
    const extraPrompt = String(body.extraPrompt || "").trim().slice(0, 1500);

    if (!token) {
      return jsonResponse({ success: false, message: "Token sesi tidak ditemukan. Silakan login ulang." }, 401);
    }

    // 1. Verifikasi sesi Guru/Admin via cbt_api
    const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
    const supabaseApiKey = Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "";
    if (!supabaseUrl || !supabaseApiKey) {
      return jsonResponse({ success: false, message: "Konfigurasi Supabase Edge Function tidak lengkap." }, 500);
    }

    const rpcHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      "apikey": supabaseApiKey,
    };
    if (supabaseApiKey.startsWith("eyJ")) {
      rpcHeaders["Authorization"] = `Bearer ${supabaseApiKey}`;
    }

    const authResp = await fetch(`${supabaseUrl}/rest/v1/rpc/cbt_api`, {
      method: "POST",
      headers: rpcHeaders,
      body: JSON.stringify({ p_action: "validateSessionToken", p_args: [token] }),
    });

    if (!authResp.ok) {
      return jsonResponse({ success: false, message: "Gagal memverifikasi sesi guru ke Supabase." }, 401);
    }
    const authJson = (await authResp.json()) as { success?: boolean; session?: { Role?: string } };
    if (!authJson?.success || authJson?.session?.Role !== "GURU") {
      return jsonResponse({
        success: false,
        message: "Akses ditolak: fitur AI hanya dapat digunakan oleh akun Guru atau Admin yang sedang login.",
      }, 403);
    }

    // 2. Cek API Key Gemini dari Supabase Secrets
    const geminiKey = (Deno.env.get("GEMINI_API_KEY") || "").trim();
    if (!geminiKey) {
      return jsonResponse({
        success: false,
        code: "MISSING_GEMINI_KEY",
        message: "API Key Gemini (GEMINI_API_KEY) belum diatur di Dashboard Supabase → Edge Functions → Secrets.",
      }, 400);
    }

    // 3. Validasi isi dokumen
    if (fileType === "pdf") {
      if (!pdfBase64) {
        return jsonResponse({ success: false, message: "File PDF kosong atau gagal dibaca." }, 400);
      }
      if (pdfBase64.length > 16_000_000) {
        return jsonResponse({ success: false, message: "Ukuran file PDF terlalu besar (maksimal sekitar 10 MB)." }, 400);
      }
    } else if (!extractedText) {
      return jsonResponse({ success: false, message: "Tidak ada teks soal/materi yang terbaca dari dokumen." }, 400);
    }

    const promptText = buildPrompt({
      mode,
      questionCount,
      questionTypePreference,
      difficultyPreference,
      extraPrompt,
      fileName,
    });

    const parts: Array<Record<string, unknown>> = [];
    if (fileType === "pdf") {
      parts.push({
        inlineData: {
          mimeType: "application/pdf",
          data: pdfBase64,
        },
      });
      parts.push({ text: promptText });
    } else {
      const clipped = extractedText.length > 180_000
        ? extractedText.slice(0, 180_000) + "\n[...dokumen dipotong karena terlalu panjang...]"
        : extractedText;
      parts.push({ text: `${promptText}\n\n=== ISI DOKUMEN (${fileName}) ===\n${clipped}` });
    }

    const configuredModel = (Deno.env.get("GEMINI_MODEL") || "").trim();
    const modelsToTry = configuredModel
      ? [configuredModel]
      : ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-neon"];

    let geminiResultJson: Record<string, unknown> | null = null;
    let modelUsed = "";
    let lastErrorStatus = 500;
    let lastErrorMessage = "Gagal menghubungi API Gemini.";

    for (const model of modelsToTry) {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              temperature: mode === "PARSE" ? 0.1 : 0.4,
              responseMimeType: "application/json",
              maxOutputTokens: 16384,
            },
          }),
          signal: AbortSignal.timeout(110_000),
        }
      );

      if (resp.ok) {
        geminiResultJson = (await resp.json()) as Record<string, unknown>;
        modelUsed = model;
        break;
      }

      lastErrorStatus = resp.status;
      const errBody = await resp.text();
      lastErrorMessage = errBody.slice(0, 300);

      // Coba model cadangan hanya jika model tidak ditemukan (404) atau sedang padat (503)
      if (resp.status === 404 || resp.status === 503) {
        continue;
      }
      break;
    }

    if (!geminiResultJson) {
      if (lastErrorStatus === 429) {
        return jsonResponse({
          success: false,
          message: "Kuota gratis Gemini sedang penuh / terkena batas per menit. Tunggu 1 menit lalu coba lagi.",
        }, 429);
      }
      if (lastErrorStatus === 400 || lastErrorStatus === 401 || lastErrorStatus === 403) {
        return jsonResponse({
          success: false,
          message: "API Key Gemini (GEMINI_API_KEY) tidak valid atau ditolak Google AI Studio. Periksa kembali key di Supabase Secrets.",
        }, 400);
      }
      return jsonResponse({
        success: false,
        message: `Gagal memproses AI (HTTP ${lastErrorStatus}): ${lastErrorMessage}`,
      }, 502);
    }

    const candidates = Array.isArray(geminiResultJson.candidates) ? geminiResultJson.candidates : [];
    const firstCandidate = (candidates[0] || {}) as Record<string, unknown>;
    const content = (firstCandidate.content || {}) as Record<string, unknown>;
    const respParts = Array.isArray(content.parts) ? content.parts : [];
    const rawOutputText = respParts
      .map((p) => (p && typeof p === "object" ? String((p as Record<string, unknown>).text || "") : ""))
      .join("")
      .trim();

    if (!rawOutputText) {
      return jsonResponse({
        success: false,
        message: "AI tidak mengembalikan teks jawaban. Coba lagi atau gunakan file yang lebih jelas.",
      }, 502);
    }

    const parsed = parseGeminiJsonText(rawOutputText);
    const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
    const questions = normalizeQuestions(rawQuestions);
    const validCount = questions.filter((q) => q.isValid).length;

    return jsonResponse({
      success: true,
      modelUsed,
      totalRead: questions.length,
      validCount,
      invalidCount: questions.length - validCount,
      questions,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return jsonResponse({
      success: false,
      message: "Terjadi kesalahan saat memproses soal AI: " + msg,
    }, 500);
  }
});
