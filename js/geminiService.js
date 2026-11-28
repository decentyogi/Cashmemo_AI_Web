/**
 * GeminiVisionService for Cashmemo Web
 * Mirrors GeminiVisionService.kt:
 * - Direct browser-to-Gemini REST API calls using the key from localStorage only
 * - v1beta/models listing & flash priority sorting (Detect Models)
 * - Image resize/JPEG compression before upload
 * - Automatic fallback to an available flash model on 404
 * - Exact error messages matching Android app
 */
(function (window) {
  'use strict';

  const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
  const MODEL_PRIORITY = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3-flash',
    'gemini-2.5-flash',
    'gemini-2.0-flash'
  ];

  function modelPriorityScore(name) {
    const clean = String(name || '').toLowerCase();
    for (let i = 0; i < MODEL_PRIORITY.length; i++) {
      if (clean.startsWith(MODEL_PRIORITY[i])) return i;
    }
    return MODEL_PRIORITY.length + 1;
  }

  function mapGeminiHttpError(status, detail = '') {
    if (status === 429) return 'Gemini free-tier limit reached. Try later or use another AI.';
    if (status === 400 || status === 403) return 'Gemini rejected the API key.';
    if (status === 404) return 'Gemini model not found.';
    return `Gemini error (${status})${detail ? ': ' + detail : ''}`;
  }

  async function listFlashModels(apiKey) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) {
      throw new Error('No Gemini API key set. Add your key in Settings -> AI scanning.');
    }
    let res;
    try {
      res = await fetch(`${BASE_URL}/models?key=${encodeURIComponent(cleanKey)}`, {
        method: 'GET',
        cache: 'no-cache'
      });
    } catch (_e) {
      throw new Error("No internet - couldn't reach Gemini.");
    }

    if (!res.ok) {
      let msg = '';
      try {
        const j = await res.json();
        msg = j?.error?.message || '';
      } catch (_e) {}
      throw new Error(mapGeminiHttpError(res.status, msg));
    }

    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];
    const filtered = models
      .filter(m => {
        const name = String(m.name || '').replace(/^models\//, '').toLowerCase();
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        return (
          name.includes('flash') &&
          !name.includes('tts') &&
          !name.includes('audio') &&
          !name.includes('image') &&
          (methods.length === 0 || methods.includes('generateContent'))
        );
      })
      .map(m => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);

    filtered.sort((a, b) => {
      const sa = modelPriorityScore(a);
      const sb = modelPriorityScore(b);
      if (sa !== sb) return sa - sb;
      return b.localeCompare(a);
    });
    return filtered;
  }

  function compressImageFileToBase64(file, maxSide = 1600, quality = 0.85) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read selected image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (Math.max(w, h) > maxSide) {
            const scale = maxSide / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const base64 = dataUrl.split(',')[1] || '';
          resolve({ base64, mimeType: 'image/jpeg', previewDataUrl: dataUrl });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function callGenerateContent(apiKey, modelName, prompt, base64Image, mimeType = 'image/jpeg', expectJson = false) {
    const cleanModel = String(modelName || 'gemini-3.5-flash').trim().replace(/^models\//, '') || 'gemini-3.5-flash';
    const body = {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Image } }
          ]
        }
      ],
      generationConfig: expectJson
        ? { temperature: 0.1, responseMimeType: 'application/json' }
        : { temperature: 0.1 }
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    let res;
    try {
      res = await fetch(
        `${BASE_URL}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        }
      );
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') {
        throw new Error('Gemini timed out — try a clearer photo or paste AI text.');
      }
      throw new Error("No internet - couldn't reach Gemini.");
    }
    clearTimeout(timer);

    if (!res.ok) {
      let msg = '';
      try {
        const j = await res.json();
        msg = j?.error?.message || '';
      } catch (_e) {}
      const error = new Error(mapGeminiHttpError(res.status, msg));
      error.status = res.status;
      throw error;
    }

    const json = await res.json();
    const parts = json?.candidates?.[0]?.content?.parts || [];
    const text = parts.map(p => p.text || '').join('\n').trim();
    if (!text) {
      throw new Error('Gemini returned an empty response. Try again or paste AI text.');
    }
    return { text, modelUsed: cleanModel };
  }

  async function scanImageWithFallback({ apiKey, preferredModel, prompt, base64, mimeType = 'image/jpeg', expectJson = false, onFallbackModel }) {
    const cleanKey = String(apiKey || '').trim();
    if (!cleanKey) {
      throw new Error('No Gemini API key set. Add your key in Settings -> AI scanning.');
    }

    const modelToTry = String(preferredModel || 'gemini-3.5-flash').trim() || 'gemini-3.5-flash';
    try {
      return await callGenerateContent(cleanKey, modelToTry, prompt, base64, mimeType, expectJson);
    } catch (err) {
      if (err && err.status === 404) {
        const available = await listFlashModels(cleanKey);
        const fallback = available.find(m => m !== modelToTry);
        if (fallback) {
          if (typeof onFallbackModel === 'function') {
            try { await onFallbackModel(fallback); } catch (_e) {}
          }
          return await callGenerateContent(cleanKey, fallback, prompt, base64, mimeType, expectJson);
        }
      }
      throw err;
    }
  }

  window.CashmemoGeminiService = {
    listFlashModels,
    compressImageFileToBase64,
    scanImageWithFallback,
    mapGeminiHttpError
  };
})(window);
