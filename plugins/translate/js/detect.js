'use strict';

// 与启动器 smart 识别保持一致：过滤路径、代码、标识符等非自然语言，并区分简体/繁体中文。
const TRADITIONAL_ONLY = new Set(
  '體國灣電車書話語說讀寫學會時來這裏裡點經與無為開關門問間聽見歲數對規範標準齊齒龍龜億萬專業東絲兩嚴喪個豐臨麗舉義樂習鄉買亂爭虧雲亞產畝親鎮鏈嗎員圓圖團場壩塊堅壇壞壽夾奪妝婦媽嬌孫寧寶實寵審憲宮寬賓寢導將爾塵堯噴嚀囑嚇嚐聖樹樸機檢欄樣橋權歐陽離難響頁頂項順須頌預領頭題額顏願類顧顯風飄飛飲飯飽飾養餘館馬馳駐駕駭驗驚髮鬥鬧鬱魯鮮鳥鳴鴨鵝鶴鷹鹹鹽麥黃黨黴鼻齡龐幫們麼樣種處許訴論設訪証評識請課誰調談謝讓變還進遠運達選遺邁聲軍農載較輔輕輛輝輩輪軟軸輸轉辦辭辯邊遼後複臺麵隻係歷劃幹準'.split(
    '',
  ),
);
const FOREIGN_SCRIPT =
  /[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0370-\u03ff\u0600-\u06ff\u0590-\u05ff\u0e00-\u0e7f\u0900-\u097f\u3400-\u4dbf]/u;
const ANY_LANGUAGE_CHAR =
  /[A-Za-z\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff\u0370-\u03ff\u0600-\u06ff\u0590-\u05ff\u0e00-\u0e7f\u0900-\u097f]/u;
const TEXT_LIMIT = 20 * 1024;

const LANGUAGES = {
  auto: '自动检测',
  'zh-CN': '简体中文',
  'zh-Hant': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
  ru: 'Русский',
  it: 'Italiano',
  pt: 'Português',
  ar: 'العربية',
  el: 'Ελληνικά',
  he: 'עברית',
  th: 'ไทย',
  hi: 'हिन्दी',
};

const LATIN_HINTS = [
  { code: 'fr', words: /\b(le|la|les|des|une|un|est|sont|bonjour|merci|vous|nous|avec|pour|dans)\b/i },
  { code: 'de', words: /\b(der|die|das|und|ist|sind|hallo|danke|sie|mit|für|nicht|ein|eine)\b/i },
  { code: 'es', words: /\b(el|la|los|las|hola|gracias|que|para|por|con|una|unos|está)\b/i },
  { code: 'it', words: /\b(il|lo|la|gli|ciao|grazie|che|per|con|una|sono|questo)\b/i },
  { code: 'pt', words: /\b(o|a|os|as|olá|obrigado|que|para|com|uma|não|estou)\b/i },
];

function isTraditionalChinese(text) {
  for (const char of text) {
    if (TRADITIONAL_ONLY.has(char)) return true;
  }
  return false;
}

function isNonLanguageText(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed || trimmed.length > TEXT_LIMIT) return true;
  if (!ANY_LANGUAGE_CHAR.test(trimmed)) return true;
  // URL、邮箱、磁盘路径与文件路径
  if (/^(https?|ftp|file):\/\//i.test(trimmed) || /^www\./i.test(trimmed)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return true;
  if (/^[a-zA-Z]:[\\/]/.test(trimmed) || /^\\\\[^\\\s]+\\[^\\\s]+/.test(trimmed)) return true;
  if (/^~\/[\w.-]+/.test(trimmed) || /^\/[\w.@~+-]+(?:\/[\w.@~+-]*)*$/.test(trimmed)) return true;
  // 无空白的字符串：路径片段、文件名、标识符、代码、命令行等
  if (!/\s/.test(trimmed)) {
    if (/[\\/]/.test(trimmed) && /^[\w.\/\\:@~$#()[\]{}-]+$/.test(trimmed)) return true;
    if (
      /^[\w.-]+\.(json|js|ts|tsx|jsx|html|css|md|txt|png|jpe?g|gif|webp|svg|ico|zip|exe|dll|pdf|docx?|xlsx?|py|java|cpp|h|go|rs|ya?ml|toml|ini|log|lock|mp3|mp4)$/i.test(
        trimmed,
      )
    ) {
      return true;
    }
    if (/^[a-f0-9-]{8,}$/i.test(trimmed) || /^[A-Z0-9_]{2,}$/.test(trimmed)) return true;
    if (/^[\w$.:\/\\@#+\-~*^&|!?=<>[\]{}()'",`]+$/.test(trimmed)) {
      if (/[_.:\/\\@#=<>{}()[\]~*^&|]/.test(trimmed)) return true;
      if (/[A-Z]/.test(trimmed.slice(1)) || trimmed.length > 24) return true;
    }
  }
  if (
    /[{}<>]=|=>|::|\(\)\s*\{|<\/?[a-z][\w-]*\s*\/?>/i.test(trimmed) ||
    /\b(const|let|var|function|return|import|export|class|def|public|private|async)\b|[\w$)\]]\s*=\s*[\d"'`[{]/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (!/[a-z]{2,}/i.test(trimmed) && !/[^\x00-\x7f]/.test(trimmed)) return true;
  return false;
}

function guessLanguage(text) {
  const trimmed = String(text || '').trim();
  if (/[\u3040-\u30ff]/.test(trimmed)) return { code: 'ja', name: LANGUAGES.ja };
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(trimmed)) return { code: 'ko', name: LANGUAGES.ko };
  if (/[\u0400-\u04ff]/.test(trimmed)) return { code: 'ru', name: LANGUAGES.ru };
  if (/[\u0370-\u03ff]/.test(trimmed)) return { code: 'el', name: LANGUAGES.el };
  if (/[\u0600-\u06ff]/.test(trimmed)) return { code: 'ar', name: LANGUAGES.ar };
  if (/[\u0590-\u05ff]/.test(trimmed)) return { code: 'he', name: LANGUAGES.he };
  if (/[\u0e00-\u0e7f]/.test(trimmed)) return { code: 'th', name: LANGUAGES.th };
  if (/[\u0900-\u097f]/.test(trimmed)) return { code: 'hi', name: LANGUAGES.hi };
  if (isTraditionalChinese(trimmed)) return { code: 'zh-Hant', name: LANGUAGES['zh-Hant'] };
  if (/[\u3400-\u4dbf\u{20000}-\u{2a6df}]/u.test(trimmed)) {
    return { code: 'zh-CN', name: LANGUAGES['zh-CN'] };
  }
  for (const hint of LATIN_HINTS) {
    if (hint.words.test(trimmed)) return { code: hint.code, name: LANGUAGES[hint.code] };
  }
  return { code: 'en', name: LANGUAGES.en };
}

// 中英混排的错误报告/日志：虽然有少量中文，但主体为英文，仍值得翻译。
function isForeignDominant(text) {
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length;
  const words = (text.match(/[A-Za-z]{2,}/g) || []).length;
  return latin >= 60 && words >= 12 && latin >= cjk * 2.5;
}

function classify(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { kind: 'empty' };
  if (isNonLanguageText(trimmed)) return { kind: 'ignored', reason: '路径、文件名或代码，已跳过' };

  if (FOREIGN_SCRIPT.test(trimmed)) {
    const guess = guessLanguage(trimmed);
    return { kind: 'translatable', language: guess.code, name: guess.name };
  }
  if (/[\u3400-\u9fff]/.test(trimmed)) {
    if (isTraditionalChinese(trimmed)) {
      return { kind: 'translatable', language: 'zh-Hant', name: LANGUAGES['zh-Hant'] };
    }
    if (isForeignDominant(trimmed)) {
      return { kind: 'translatable', language: 'en', name: LANGUAGES.en };
    }
    return { kind: 'simplified', language: 'zh-CN', name: LANGUAGES['zh-CN'] };
  }
  if (/[a-z]{2,}/i.test(trimmed)) {
    const guess = guessLanguage(trimmed);
    return { kind: 'translatable', language: guess.code, name: guess.name };
  }
  return { kind: 'ignored', reason: '未识别到可翻译的自然语言' };
}

window.ctTranslateDetect = { classify, isNonLanguageText, guessLanguage, LANGUAGES };
