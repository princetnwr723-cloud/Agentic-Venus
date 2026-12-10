"use client";
// Language support for the website, the desktop app and the mobile app (both load the website, so this one file covers all three).
// How it works: the chosen language is saved in localStorage + a cookie, and components/I18nEngine.tsx translates the whole page
// into it (every screen, including text we have not written a dictionary for). English is the source language.

export type Lang = { code: string; name: string; native: string; rtl?: boolean };

export const LANGS: Lang[] = [
  { code: "en", name: "English", native: "English" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "bn", name: "Bengali", native: "বাংলা" },
  { code: "ta", name: "Tamil", native: "தமிழ்" },
  { code: "te", name: "Telugu", native: "తెలుగు" },
  { code: "mr", name: "Marathi", native: "मराठी" },
  { code: "gu", name: "Gujarati", native: "ગુજરાતી" },
  { code: "kn", name: "Kannada", native: "ಕನ್ನಡ" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
  { code: "pa", name: "Punjabi", native: "ਪੰਜਾਬੀ" },
  { code: "or", name: "Odia", native: "ଓଡ଼ିଆ" },
  { code: "as", name: "Assamese", native: "অসমীয়া" },
  { code: "ne", name: "Nepali", native: "नेपाली" },
  { code: "si", name: "Sinhala", native: "සිංහල" },
  { code: "ur", name: "Urdu", native: "اردو", rtl: true },
  { code: "ar", name: "Arabic", native: "العربية", rtl: true },
  { code: "fa", name: "Persian", native: "فارسی", rtl: true },
  { code: "he", name: "Hebrew", native: "עברית", rtl: true },
  { code: "ps", name: "Pashto", native: "پښتو", rtl: true },
  { code: "sd", name: "Sindhi", native: "سنڌي", rtl: true },
  { code: "ku", name: "Kurdish", native: "Kurdî" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "es", name: "Spanish", native: "Español" },
  { code: "pt", name: "Portuguese", native: "Português" },
  { code: "fr", name: "French", native: "Français" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "nl", name: "Dutch", native: "Nederlands" },
  { code: "ru", name: "Russian", native: "Русский" },
  { code: "uk", name: "Ukrainian", native: "Українська" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "cs", name: "Czech", native: "Čeština" },
  { code: "sk", name: "Slovak", native: "Slovenčina" },
  { code: "hu", name: "Hungarian", native: "Magyar" },
  { code: "ro", name: "Romanian", native: "Română" },
  { code: "bg", name: "Bulgarian", native: "Български" },
  { code: "sr", name: "Serbian", native: "Српски" },
  { code: "hr", name: "Croatian", native: "Hrvatski" },
  { code: "sl", name: "Slovenian", native: "Slovenščina" },
  { code: "bs", name: "Bosnian", native: "Bosanski" },
  { code: "mk", name: "Macedonian", native: "Македонски" },
  { code: "sq", name: "Albanian", native: "Shqip" },
  { code: "el", name: "Greek", native: "Ελληνικά" },
  { code: "sv", name: "Swedish", native: "Svenska" },
  { code: "no", name: "Norwegian", native: "Norsk" },
  { code: "da", name: "Danish", native: "Dansk" },
  { code: "fi", name: "Finnish", native: "Suomi" },
  { code: "is", name: "Icelandic", native: "Íslenska" },
  { code: "et", name: "Estonian", native: "Eesti" },
  { code: "lv", name: "Latvian", native: "Latviešu" },
  { code: "lt", name: "Lithuanian", native: "Lietuvių" },
  { code: "be", name: "Belarusian", native: "Беларуская" },
  { code: "ga", name: "Irish", native: "Gaeilge" },
  { code: "cy", name: "Welsh", native: "Cymraeg" },
  { code: "ca", name: "Catalan", native: "Català" },
  { code: "gl", name: "Galician", native: "Galego" },
  { code: "eu", name: "Basque", native: "Euskara" },
  { code: "mt", name: "Maltese", native: "Malti" },
  { code: "lb", name: "Luxembourgish", native: "Lëtzebuergesch" },
  { code: "zh-CN", name: "Chinese (Simplified)", native: "简体中文" },
  { code: "zh-TW", name: "Chinese (Traditional)", native: "繁體中文" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "vi", name: "Vietnamese", native: "Tiếng Việt" },
  { code: "th", name: "Thai", native: "ไทย" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "ms", name: "Malay", native: "Bahasa Melayu" },
  { code: "tl", name: "Filipino", native: "Filipino" },
  { code: "jw", name: "Javanese", native: "Basa Jawa" },
  { code: "su", name: "Sundanese", native: "Basa Sunda" },
  { code: "km", name: "Khmer", native: "ខ្មែរ" },
  { code: "lo", name: "Lao", native: "ລາວ" },
  { code: "my", name: "Myanmar (Burmese)", native: "မြန်မာ" },
  { code: "mn", name: "Mongolian", native: "Монгол" },
  { code: "ka", name: "Georgian", native: "ქართული" },
  { code: "hy", name: "Armenian", native: "Հայերեն" },
  { code: "az", name: "Azerbaijani", native: "Azərbaycanca" },
  { code: "kk", name: "Kazakh", native: "Қазақша" },
  { code: "ky", name: "Kyrgyz", native: "Кыргызча" },
  { code: "uz", name: "Uzbek", native: "Oʻzbekcha" },
  { code: "tg", name: "Tajik", native: "Тоҷикӣ" },
  { code: "tk", name: "Turkmen", native: "Türkmençe" },
  { code: "ug", name: "Uyghur", native: "ئۇيغۇرچە", rtl: true },
  { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "am", name: "Amharic", native: "አማርኛ" },
  { code: "ha", name: "Hausa", native: "Hausa" },
  { code: "yo", name: "Yoruba", native: "Yorùbá" },
  { code: "ig", name: "Igbo", native: "Igbo" },
  { code: "zu", name: "Zulu", native: "isiZulu" },
  { code: "xh", name: "Xhosa", native: "isiXhosa" },
  { code: "af", name: "Afrikaans", native: "Afrikaans" },
  { code: "st", name: "Sesotho", native: "Sesotho" },
  { code: "sn", name: "Shona", native: "chiShona" },
  { code: "so", name: "Somali", native: "Soomaali" },
  { code: "mg", name: "Malagasy", native: "Malagasy" },
  { code: "ny", name: "Chichewa", native: "Chichewa" },
  { code: "rw", name: "Kinyarwanda", native: "Kinyarwanda" },
  { code: "ht", name: "Haitian Creole", native: "Kreyòl ayisyen" },
  { code: "haw", name: "Hawaiian", native: "ʻŌlelo Hawaiʻi" },
  { code: "mi", name: "Maori", native: "Te Reo Māori" },
  { code: "sm", name: "Samoan", native: "Gagana Samoa" },
  { code: "eo", name: "Esperanto", native: "Esperanto" },
  { code: "la", name: "Latin", native: "Latina" },
  { code: "yi", name: "Yiddish", native: "ייִדיש", rtl: true },
];

const KEY = "av:lang";
const COOKIE = "googtrans"; // the cookie the translation engine reads: "/en/<code>"

export const langByCode = (code: string) => LANGS.find((l) => l.code === code) ?? LANGS[0];

export function savedLang(): string {
  try {
    const v = localStorage.getItem(KEY);
    if (v && LANGS.some((l) => l.code === v)) return v;
  } catch { /* storage blocked */ }
  return "en";
}

function writeCookie(value: string, maxAge: number) {
  const host = location.hostname;
  const base = `${COOKIE}=${value}; path=/; max-age=${maxAge}; SameSite=Lax`;
  document.cookie = base;
  // the engine also looks for the cookie on the bare domain, so write it there too (and clear it there too)
  if (host.includes(".")) document.cookie = `${base}; domain=.${host.replace(/^www\./, "")}`;
}

/** Saves the language and reloads once, so the whole page (and every panel) is translated from the start. */
export function setLang(code: string) {
  const next = LANGS.some((l) => l.code === code) ? code : "en";
  try { localStorage.setItem(KEY, next); } catch { /* storage blocked */ }
  if (next === "en") writeCookie("", 0);
  else writeCookie(`/en/${next}`, 60 * 60 * 24 * 365);
  location.reload();
}
