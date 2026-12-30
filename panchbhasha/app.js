(() => {
  "use strict";

  // Security: refuse to run inside another site's frame (clickjacking). GitHub Pages cannot send frame-ancestors.
  if (window.top !== window.self) {
    document.documentElement.textContent = "";
    try { window.top.location.href = window.self.location.href; } catch {}
    return;
  }

  // Chip labels are Roman (Hinglish UI). Output stays in each language's own script.
  const LANGS = {
    en:  { name: "English",  speech: "en-IN", htmlLang: "en" },
    hi:  { name: "Hindi",    speech: "hi-IN", htmlLang: "hi" },
    hinglish: { name: "Hinglish", speech: "hi-IN", htmlLang: "hi-Latn" },
    sa:  { name: "Sanskrit", speech: "hi-IN", htmlLang: "sa" },
    mr:  { name: "Marathi",  speech: "mr-IN", htmlLang: "mr" },
    mwr: { name: "Marwadi",  speech: "hi-IN", htmlLang: "mwr" }
  };
  const CODES = Object.keys(LANGS);
  const MAX = 5000;
  const CHUNK = 3500;
  const STORE = "panchbhasha:v1";
  const nameOf = (c) => (LANGS[c] ? LANGS[c].name : c);

  const $ = (id) => document.getElementById(id);
  const desk = $("desk"), src = $("src"), out = $("out"), count = $("count"), outMeta = $("outMeta");
  const fromGroup = $("fromGroup"), toGroup = $("toGroup"), fromSelect = $("fromSelect"), toSelect = $("toSelect");
  const goBtn = $("goBtn"), swapBtn = $("swapBtn"), clearBtn = $("clearBtn"), pasteBtn = $("pasteBtn");
  const copyBtn = $("copyBtn"), speakBtn = $("speakBtn"), speakSrcBtn = $("speakSrcBtn"), checkBtn = $("checkBtn");
  const check = $("check"), checkHead = $("checkHead"), checkText = $("checkText"), checkHint = $("checkHint");
  const histList = $("histList"), histEmpty = $("histEmpty"), clearHistBtn = $("clearHistBtn");
  const toastEl = $("toast");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  const saved = loadState();
  const isLang = (c) => typeof c === "string" && Object.prototype.hasOwnProperty.call(LANGS, c);
  const okItem = (x) => x && typeof x === "object" && isLang(x.to) && (isLang(x.from) || typeof x.from === "string")
    && typeof x.src === "string" && typeof x.out === "string" && x.src.length <= 5000 && x.out.length <= 20000;
  const state = {
    from: saved.from === "auto" || isLang(saved.from) ? saved.from : "auto",
    to: isLang(saved.to) ? saved.to : "hi",
    detected: null,
    result: "",
    resultFor: "",
    resultTo: "",
    history: Array.isArray(saved.history) ? saved.history.filter(okItem).slice(0, 12) : []
  };
  if (state.from === state.to) state.to = state.to === "hi" ? "en" : "hi";

  let controller = null, debounceId = 0, reqId = 0;

  /* ---------------- language chips ---------------- */
  function chip(code, label, group) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.setAttribute("role", "radio");
    b.dataset.code = code;
    b.textContent = label;
    b.addEventListener("click", () => pick(group, code));
    return b;
  }
  function buildChips() {
    fromGroup.append(chip("auto", "Auto pehchan", "from"));
    CODES.forEach(c => fromGroup.append(chip(c, LANGS[c].name, "from")));
    CODES.forEach(c => toGroup.append(chip(c, LANGS[c].name, "to")));
    [fromGroup, toGroup].forEach(g => g.addEventListener("keydown", radioKeys));
    // the same choices as dropdowns (shown on phones)
    fromSelect.add(new Option("Auto pehchan", "auto"));
    CODES.forEach(c => { fromSelect.add(new Option(LANGS[c].name, c)); toSelect.add(new Option(LANGS[c].name, c)); });
    fromSelect.addEventListener("change", () => pick("from", fromSelect.value));
    toSelect.addEventListener("change", () => pick("to", toSelect.value));
  }
  function radioKeys(e) {
    const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll(".chip")];
    let i = items.indexOf(document.activeElement);
    if (e.key === "Home") i = 0;
    else if (e.key === "End") i = items.length - 1;
    else i = (i + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[i].focus();
    items[i].click();
  }
  function renderChips() {
    fromGroup.querySelectorAll(".chip").forEach(b => {
      const on = b.dataset.code === state.from;
      b.setAttribute("aria-checked", on);
      b.tabIndex = on ? 0 : -1;
      if (b.dataset.code === "auto") {
        const d = state.from === "auto" && state.detected ? state.detected : null;
        b.textContent = d ? "Pehchani: " + nameOf(d) : "Auto pehchan";
      }
    });
    toGroup.querySelectorAll(".chip").forEach(b => {
      const on = b.dataset.code === state.to;
      b.setAttribute("aria-checked", on);
      b.tabIndex = on ? 0 : -1;
    });
    fromSelect.options[0].text = state.from === "auto" && state.detected ? "Auto: " + nameOf(state.detected) : "Auto pehchan";
    fromSelect.value = state.from;
    toSelect.value = state.to;
    swapBtn.disabled = state.from === "auto" && !LANGS[state.detected];
    src.lang = state.from !== "auto" ? LANGS[state.from].htmlLang : "";
    out.lang = LANGS[state.to].htmlLang;
    heroSync();
  }
  let heroSync = () => {}; // set by the 3D flower once it is ready
  function pick(group, code) {
    if (group === "from") {
      if (code === state.to) state.to = state.from !== "auto" ? state.from : (LANGS[state.detected] && state.detected !== code ? state.detected : (code === "hi" ? "en" : "hi"));
      state.from = code;
    } else {
      if (code === state.from) state.from = state.to;
      state.to = code;
    }
    state.detected = null;
    renderChips();
    saveState();
    if (src.value.trim()) translate();
  }

  function swap() {
    const realFrom = state.from === "auto" ? state.detected : state.from;
    if (!LANGS[realFrom]) return;
    swapBtn.classList.toggle("turned");
    // only an answer to the text now in the box may replace it, never one for older text
    const fresh = state.resultFor === src.value.trim() && state.resultTo === state.to;
    const newSrc = fresh ? state.result : "";
    state.from = state.to;
    state.to = realFrom;
    state.detected = null;
    if (newSrc) { src.value = newSrc; updateCount(); }
    renderChips();
    saveState();
    if (src.value.trim()) translate(); else resetOutput();
  }

  /* ---------------- translation engine ---------------- */
  // fetch that gives up after 12 seconds, so a service that never answers counts as failed
  async function ask(url, options, signal) {
    const c = new AbortController(), stop = () => c.abort();
    let late = false;
    const timer = setTimeout(() => { late = true; c.abort(); }, 12000);
    if (signal) { if (signal.aborted) c.abort(); else signal.addEventListener("abort", stop); }
    try {
      const r = await fetch(url, { ...options, signal: c.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (err) {
      if (late && !(signal && signal.aborted)) throw new Error("no answer in time");
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", stop);
    }
  }

  async function google(text, sl, tl, signal) {
    const url = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&dt=rm&sl=" + sl + "&tl=" + tl;
    const d = await ask(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: "q=" + encodeURIComponent(text)
    }, signal);
    const rows = Array.isArray(d && d[0]) ? d[0] : [];
    // translation rows have text at [0]; the romanization row is [null, null, "roman of translation", "roman of source"]
    const textOut = rows.filter(s => s && s[0] != null).map(s => s[0]).join("");
    if (!textOut.trim()) throw new Error("empty reply");
    const rmRow = rows.find(s => s && s[0] == null && s[1] == null && typeof s[2] === "string");
    return { text: textOut, roman: rmRow ? rmRow[2] : null, detected: typeof d[2] === "string" ? d[2] : null };
  }

  /* Hinglish (Roman) -> Devanagari Hindi, word by word, punctuation kept as typed */
  const translitCache = new Map();
  async function toDevanagari(text, signal) {
    const words = [...new Set((text.match(/[A-Za-z]+/g) || []).map(w => w.toLowerCase()))].filter(w => !translitCache.has(w));
    for (let i = 0; i < words.length; i += 120) {
      const batch = words.slice(i, i + 120);
      const url = "https://inputtools.google.com/request?itc=hi-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8&text=" + encodeURIComponent(batch.join(" "));
      const d = await ask(url, {}, signal);
      if (d[0] !== "SUCCESS") throw new Error("transliteration failed");
      const got = d[1].map(seg => (seg[1] && seg[1][0]) || seg[0]).join(" ").trim().split(/\s+/);
      if (got.length === batch.length) batch.forEach((w, k) => translitCache.set(w, got[k]));
      else {
        // segment count drifted: fall back to one word per request for this batch
        await Promise.all(batch.map(async w => {
          let got1 = w;
          try {
            const d1 = await ask("https://inputtools.google.com/request?itc=hi-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8&text=" + encodeURIComponent(w), {}, signal);
            got1 = (d1[0] === "SUCCESS" && d1[1] && d1[1][0] && d1[1][0][1] && d1[1][0][1][0]) || w;
          } catch (err) { if (err.name === "AbortError") throw err; }
          translitCache.set(w, got1);
        }));
      }
    }
    return text.replace(/[A-Za-z]+/g, w => translitCache.get(w.toLowerCase()) || w);
  }
  /* Devanagari -> everyday Hinglish spelling, used only when Google's romanization is unavailable.
     Simple rules: long vowels written short (aa -> a), inherent "a" dropped at word end and in the
     usual middle position (chahati -> chahti). Not perfect, but readable. */
  const R_CONS = { "क":"k","ख":"kh","ग":"g","घ":"gh","ङ":"n","च":"ch","छ":"chh","ज":"j","झ":"jh","ञ":"n",
    "ट":"t","ठ":"th","ड":"d","ढ":"dh","ण":"n","त":"t","थ":"th","द":"d","ध":"dh","न":"n","प":"p","फ":"ph",
    "ब":"b","भ":"bh","म":"m","य":"y","र":"r","ल":"l","ळ":"l","व":"v","श":"sh","ष":"sh","स":"s","ह":"h" };
  const R_NUKTA = { "क":"q","ख":"kh","ग":"gh","ज":"z","ड":"r","ढ":"rh","फ":"f" };
  const R_VOW = { "अ":"a","आ":"a","इ":"i","ई":"i","उ":"u","ऊ":"u","ऋ":"ri","ए":"e","ऐ":"ai","ओ":"o","औ":"au","ऑ":"o" };
  const R_MATRA = { "ा":"a","ि":"i","ी":"i","ु":"u","ू":"u","ृ":"ri","े":"e","ै":"ai","ो":"o","ौ":"au","ॉ":"o" };
  function toRoman(text) {
    return text.normalize("NFD").replace(/[\u0900-\u097F]+/g, word => {
      const units = []; // { c: consonant roman, v: vowel roman or null (inherent a) or "" (virama) } or { v } for vowels/signs
      for (let i = 0; i < word.length; i++) {
        const ch = word[i];
        if (R_CONS[ch]) {
          let c = R_CONS[ch];
          if (word[i + 1] === "\u093C") { c = R_NUKTA[ch] || c; i++; }
          let v = null;
          const n = word[i + 1];
          if (R_MATRA[n] !== undefined) { v = R_MATRA[n]; i++; }
          else if (n === "\u094D") { v = ""; i++; }
          units.push({ c, v });
        } else if (R_VOW[ch]) units.push({ c: "", v: R_VOW[ch] });
        else if (ch === "ं" || ch === "ँ") units.push({ c: "", v: "n", nasal: true });
        else if (ch === "ः") units.push({ c: "", v: "h", nasal: true });
        else if (ch === "।" || ch === "॥") units.push({ c: "", v: "." , nasal: true });
        else if (/[०-९]/.test(ch)) units.push({ c: "", v: String(ch.charCodeAt(0) - 0x966), nasal: true });
      }
      // inherent "a": dropped at word end, and in the middle when a vowel sound comes before
      // and a consonant with its own vowel sign comes after (chahati -> chahti, jayapur -> jaypur)
      const dropped = [];
      return units.map((u, k) => {
        if (!u.c || u.v !== null) return u.c + u.v;
        const last = units.slice(k + 1).every(x => x.nasal);
        // the final "a" is heard only after some joined consonants: satya, mitra, shukla, but dost, shabd
        if (last && k > 0 && (units[k - 1].v !== "" || !/^[yrlvn]$/.test(u.c))) { dropped[k] = true; return u.c; }
        const prev = units[k - 1], next = units[k + 1];
        const prevVowel = k > 0 && !prev.nasal && prev.v !== "" && !dropped[k - 1];
        const nextFull = next && next.c && next.v !== null && next.v !== "";
        if (prevVowel && nextFull) { dropped[k] = true; return u.c; }
        return u.c + "a";
      }).join("");
    });
  }
  function tidyRoman(s) {
    return s.replace(/\s+([,.!?])/g, "$1").replace(/(^|[.!?]\s+|\n)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  }
  // Romanization lowercases everything; restore names the user capitalised mid-sentence (Jodhpur, Rahul, India)
  function keepNames(source, roman) {
    const names = new Map();
    // capitalised words that do not start a sentence (no lookbehind: older iPhones cannot parse it)
    source.split(/[.!?]+/).forEach(sentence => {
      (sentence.trim().match(/\b[A-Z][a-z]+/g) || []).slice(/^[A-Z][a-z]/.test(sentence.trim()) ? 1 : 0)
        .forEach(n => names.set(n.toLowerCase(), n));
    });
    if (!names.size) return roman;
    return roman.replace(/\b[A-Za-z]+\b/g, w => names.get(w.toLowerCase()) || w);
  }
  // Offline guess, used only when Google cannot detect the language: enough everyday Hindi words = Hinglish
  const HINGLISH_WORDS = new Set(("hai hain ho hoon hun tha thi kya kyu kyun kyon kaise kaisa kahan kab kaun " +
    "main mai mein mujhe mera meri mere hum ham humara tum tumhara aap aapka apna wo woh ye yeh unka uska " +
    "nahi nahin haan ji ka ki ke ko se aur bhi toh raha rahi rahe gaya gayi karo karna kar " +
    "ja jana jao aao aana chahiye chahta chahti accha acha theek thik bahut sab kuch kal aaj abhi ghar " +
    "bhai yaar dost pani khana kitna kitne batao bolo suno dekho").split(" "));
  function looksHinglish(text) {
    const words = (text.toLowerCase().match(/[a-z]+/g) || []);
    if (!words.length) return false;
    const hits = words.filter(w => HINGLISH_WORDS.has(w)).length;
    return hits >= 1 && hits / words.length >= 0.3;
  }
  const isLatin = (s) => {
    const letters = s.replace(/[\s\d\p{P}\p{S}]/gu, "");
    return letters.length > 0 && (letters.match(/[A-Za-z]/g) || []).length / letters.length > 0.6;
  };

  async function myMemory(text, sl, tl, signal) {
    if (sl === "auto") sl = /[ऀ-ॿ]/.test(text) ? "hi" : "en";
    // MyMemory has no Marwadi: go through Hindi, the closest language it knows, and say so under the output
    if (sl === "mwr" || tl === "mwr") fallback.approx = true;
    if (sl === "mwr") sl = "hi";
    if (tl === "mwr") tl = "hi";
    if (sl === tl) return { text, detected: sl };
    const url = "https://api.mymemory.translated.net/get?langpair=" + sl + "|" + tl + "&q=";
    // For short everyday lines it prefers sentences typed in by strangers, often plainly wrong ("Good night" ->
    // "I am always with you"). An extra marker line matches none of those, so its machine translation answers.
    const MARK = "[7391-4826-5507]";
    const get = async (q) => {
      const d = await ask(url + encodeURIComponent(q), {}, signal);
      if (d.responseStatus !== 200 || !d.responseData) throw new Error(d.responseDetails || "fallback failed");
      return d;
    };
    let d = await get(text + "\n\n" + MARK);
    const marked = /\s*\[[\d०-९\s–-]+\]\s*$/;
    const answer = d.responseData.translatedText;
    if (typeof answer === "string" && marked.test(answer) && answer.replace(marked, "").trim()) d = { responseData: { translatedText: answer.replace(marked, "") } };
    else d = await get(text); // the marker came back changed: ask again without it
    // MyMemory's shared memory sometimes returns a match in the wrong script (Hindi for hi->en):
    // keep only an answer written in the target language's script
    const wantLatin = tl === "en";
    const fits = (t) => typeof t === "string" && t.trim() && (wantLatin ? !/[ऀ-ॿ]/.test(t) : /[ऀ-ॿ]/.test(t));
    let out = d.responseData.translatedText;
    if (!fits(out)) {
      const m = (d.matches || []).find(x => fits(x.translation));
      if (m) out = m.translation; // else keep MyMemory's answer: short words like "hi" can stay as they are
    }
    if (typeof out !== "string" || !out.trim()) throw new Error("empty reply");
    // it writes quotes and the like as HTML codes: "It&#39;s"
    const CODE = { "&#39;": "'", "&#039;": "'", "&quot;": '"', "&lt;": "<", "&gt;": ">", "&amp;": "&" };
    return { text: out.replace(/&(#0?39|quot|lt|gt|amp);/g, e => CODE[e]), detected: sl };
  }

  // split text into pieces of at most `max` characters, at sentence ends where possible
  function pieces(text, max) {
    if (text.length <= max) return [text];
    const parts = text.match(/[^।॥.!?\n]*[।॥.!?\n]+\s*|[^।॥.!?\n]+/g) || [text];
    const out = [];
    let cur = "";
    for (const p of parts) {
      if ((cur + p).length > max && cur) { out.push(cur); cur = ""; }
      if (p.length > max) {
        // one very long sentence: break it at spaces
        let rest = p;
        while (rest.length > max) {
          let cut = rest.lastIndexOf(" ", max);
          if (cut < max / 2) cut = max;
          out.push(rest.slice(0, cut)); rest = rest.slice(cut);
        }
        cur = rest;
      } else cur += p;
    }
    if (cur.trim()) out.push(cur);
    return out.filter(x => x.trim());
  }
  // services trim what they return: put back the spaces and line breaks around a piece
  const sameEnds = (piece, answer) => piece.match(/^\s*/)[0] + answer.trim() + piece.match(/\s*$/)[0];
  async function inPieces(fn, text, sl, tl, max, signal) {
    let detected = null;
    let joined = "";
    for (const piece of pieces(text, max)) {
      const r = await fn(piece.trim(), sl, tl, signal);
      if (!detected) detected = r.detected;
      joined += sameEnds(piece, r.text);
    }
    return { text: joined, detected };
  }
  // MyMemory takes at most ~500 characters per request
  const myMemoryLong = (text, sl, tl, signal) => inPieces(myMemory, text, sl, tl, 460, signal);

  // Second Google endpoint (the one Chrome's dictionary extension uses). Same translations as the
  // main one, but no romanization. Used when the main endpoint is busy or blocked for this visitor.
  async function google2(text, sl, tl, signal) {
    const url = "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=" + sl + "&tl=" + tl + "&q=" + encodeURIComponent(text);
    const d = await ask(url, {}, signal);
    const first = Array.isArray(d) ? d[0] : null;
    if (Array.isArray(first) && typeof first[0] === "string") return { text: first[0], detected: typeof first[1] === "string" ? first[1] : null };
    if (typeof first === "string") return { text: first, detected: null };
    throw new Error("unexpected reply");
  }
  // GET request: keep each piece short so the address stays a safe length
  const google2Long = (text, sl, tl, signal) => inPieces(google2, text, sl, tl, 600, signal);

  // Google sometimes spells common Hindi verb endings the chat way ("एग्जाम हे।", "जा रहा हु।").
  // Fix only at the end of a sentence, where "हे" cannot be the vocative "हे भगवान".
  const tidyHindi = (s) => s
    .replace(/(^|\s)हे(?=\s*[।.!?]|\s*$)/g, "$1है")
    .replace(/(^|\s)हु(?=\s*[।.!?]|\s*$)/g, "$1हूँ")
    // "मई" (the month) is kept when a date word or postposition follows: "मई में", "मई के", "मई 2025"
    .replace(/(^|[।.!?]\s*)मई(?=\s(?!में|के|का|की|को|से|तक|महीन|[०-९0-9]))/g, "$1मैं");

  // what the backup engine did during the current translation (shown under the output)
  const fallback = { used: false, approx: false, noRoman: false };
  async function translateChunks(text, sl, tl, signal) {
    const chunks = pieces(text, CHUNK);
    let detected = null;
    const outParts = [], romanParts = [];
    for (const c of chunks) {
      let res;
      try { res = await google(c, sl, tl, signal); }
      catch (err) {
        if (err.name === "AbortError") throw err;
        try { res = await google2Long(c, sl, tl, signal); }
        catch (err2) {
          if (err2.name === "AbortError") throw err2;
          res = await myMemoryLong(c, sl, tl, signal);
          fallback.used = true;
        }
        if (tl === "hi" && !res.roman) { res.text = tidyHindi(res.text); res.roman = toRoman(res.text); fallback.noRoman = true; }
      }
      if (!detected && res.detected) detected = res.detected;
      if (tl === "hi") res.text = tidyHindi(res.text);
      outParts.push(sameEnds(c, res.text));
      romanParts.push(sameEnds(c, res.roman || res.text));
    }
    return { text: outParts.join(""), roman: romanParts.join(""), detected };
  }

  // Hinglish is not a Google language: it goes in as Roman -> Devanagari Hindi,
  // and comes out as Hindi translation -> its romanization.
  async function translateText(text, sl, tl, signal) {
    let source = text, from = sl, detected = null;

    if (from === "auto" && isLatin(text)) {
      // Language probe goes to Google only. If Google is down or blocked, carry on as English
      // so the backup service can still translate instead of the whole request failing.
      let probe = null;
      try { probe = await google(text.slice(0, 400), "auto", "en", signal); }
      catch (err) {
        if (err.name === "AbortError") throw err;
        try { probe = await google2(text.slice(0, 400), "auto", "en", signal); }
        catch (err2) { if (err2.name === "AbortError") throw err2; }
      }
      if (!probe) from = looksHinglish(text) ? "hinglish" : "en";
      else if (probe.detected === "hi") from = "hinglish";
    }
    if (from === "hinglish") {
      try { source = await toDevanagari(text, signal); }
      catch (err) {
        if (err.name === "AbortError") throw err;
        const e = new Error("transliteration unavailable");
        e.translit = true;
        throw e;
      }
      from = "hi";
      detected = "hinglish";
    }

    // Marwadi dataset first: known sentences come from the dataset, the rest from Google
    const ds = await viaDataset(source, from, tl, signal);
    if (ds) {
      if (tl === "hinglish") ds.text = keepNames(text, ds.text);
      return { ...ds, detected: detected || ds.detected };
    }

    if (tl === "hinglish") {
      const res = await translateChunks(source, from, "hi", signal);
      return { text: keepNames(text, tidyRoman(res.roman)), deva: res.text, detected: detected || res.detected };
    }
    if (detected === "hinglish" && tl === "hi") return { text: source, detected };

    const res = await translateChunks(source, from, tl, signal);
    return { text: tl === "mwr" ? glossMarwadi(res.text) : res.text, detected: detected || res.detected };
  }

  /* ---------------- Marwadi dataset (Mixed Marwari Starter Dataset v1) ----------------
     Rows: [kind, marwadi, hindi, english]; kind "v" = single word, "s" = sentence.
     Starter data, not native-speaker reviewed: it can only fix what it contains. */
  const MWR_DATA = [["v","पाणी","पानी","water"],["v","घणो","बहुत","a lot / very"],["v","थोड़ो","थोड़ा","a little"],["v","काई","क्या","what"],["v","कुण","कौन","who"],["v","कठै","कहाँ","where"],["v","कद","कब","when"],["v","क्यूं","क्यों","why"],["v","म्हूं","मैं","I"],["v","थूं","तुम","you (informal)"],["v","म्हारो","मेरा","my / mine (masculine agreement)"],["v","म्हारी","मेरी","my / mine (feminine agreement)"],["v","थारो","तुम्हारा","your"],["v","घर","घर","house / home"],["v","रोटली","रोटी","flatbread"],["v","छाछ","छाछ","buttermilk"],["v","दूध","दूध","milk"],["v","बाळक","बच्चा","child"],["v","सारो","अच्छा","good (masculine form)"],["v","सारी","अच्छी","good (feminine form)"],["v","मोटो","बड़ा / मोटा","big / thick"],["v","नानो","छोटा","small"],["v","जल्दी","जल्दी","quickly / soon"],["v","सांझ","शाम","evening"],["v","सवेर","सुबह","morning"],["v","रात","रात","night"],["v","काम","काम","work"],["v","रोज","रोज़","every day"],["v","आवो","आइए / आओ","come"],["v","जावो","जाइए / जाओ","go"],["v","बैसो","बैठिए / बैठो","sit"],["v","सुणो","सुनिए / सुनो","listen"],["v","राम-राम सा","नमस्ते","traditional greeting"],["v","सा","जी (सम्मानसूचक)","honorific particle"],["v","कोनी","नहीं / नहीं है","not / no (common negation marker)"],["v","म्हारो गाँव","मेरा गाँव","my village"],["v","बाजार","बाज़ार","market"],["v","भाव","दाम","price"],["v","रस्तो","रास्ता","road / way"],["v","मित्र","दोस्त","friend"],["v","मदद","मदद","help"],["s","राम-राम सा।","नमस्ते।","Hello / greetings."],["s","थांरो नाम काई है?","आपका नाम क्या है?","What is your name?"],["s","म्हारो नाम मोहन है।","मेरा नाम मोहन है।","My name is Mohan."],["s","थूं कठै जावै है?","तुम कहाँ जा रहे हो?","Where are you going?"],["s","म्हूं बाजार जाऊँ सूं।","मैं बाज़ार जा रहा/रही हूँ।","I am going to the market."],["s","थांने काई चावै?","आपको क्या चाहिए?","What would you like?"],["s","म्हाने पाणी चावै।","मुझे पानी चाहिए।","I want water."],["s","आज घणो गरम है।","आज बहुत गर्मी है।","It is very hot today."],["s","आज मौसम सारो है।","आज मौसम अच्छा है।","The weather is good today."],["s","थूं कद आवैला?","तुम कब आओगे?","When will you come?"],["s","म्हूं काल आवूंला।","मैं कल आऊँगा/आऊँगी।","I will come tomorrow."],["s","म्हाने समझ में कोनी आयो।","मुझे समझ में नहीं आया।","I did not understand."],["s","फेर सूं बोलो।","फिर से बोलिए।","Please say that again."],["s","थोड़ो धीरे बोलो।","थोड़ा धीरे बोलिए।","Please speak a little slowly."],["s","इण रो भाव किणो है?","इसका दाम कितना है?","How much does this cost?"],["s","भाव घणो वधारो है।","दाम बहुत ज़्यादा है।","The price is too high."],["s","थोड़ो कम करो सा।","थोड़ा कम कीजिए।","Please reduce it a little."],["s","म्हारो घर इठै है।","मेरा घर यहाँ है।","My home is here."],["s","आप पधारो सा।","आप आइए / आपका स्वागत है।","Please come; you are welcome."],["s","बैठो सा, पाणी पीवो।","बैठिए और पानी पीजिए।","Please sit and have some water."],["s","खाणो तैयार है।","खाना तैयार है।","The food is ready."],["s","म्हूं काम करूं सूं।","मैं काम करता/करती हूँ।","I am working."],["s","म्हाने रस्तो बतावो।","मुझे रास्ता बताइए।","Please show me the way."],["s","घणो आभार सा।","बहुत धन्यवाद।","Thank you very much."],["s","कोई बात कोनी।","कोई बात नहीं।","No problem."],["s","म्हूं ठीक सूं।","मैं ठीक हूँ।","I am fine."],["s","थां कसा हो?","आप कैसे हैं?","How are you?"],["s","घर में सब ठीक है?","घर में सब ठीक है?","Is everything okay at home?"],["s","हां, सब बढ़िया है।","हाँ, सब अच्छा है।","Yes, everything is good."],["s","म्हाने मदद चाहिजे।","मुझे मदद चाहिए।","I need help."],["s","दरवाजो खोलो।","दरवाज़ा खोलो।","Open the door."],["s","बत्ती बंद कर दो।","लाइट बंद कर दो।","Turn off the light."],["s","म्हूं थारी बाट जोऊं सूं।","मैं आपका इंतज़ार कर रहा/रही हूँ।","I am waiting for you."],["s","अब चालां?","अब चलें?","Shall we leave now?"],["s","हां, चालो।","हाँ, चलो।","Yes, let's go."],["s","ई किण रो है?","यह किसका है?","Whose is this?"],["s","म्हारो कोनी है।","यह मेरा नहीं है।","It is not mine."],["s","थांने खबर है?","आपको पता है?","Do you know?"],["s","म्हारो घर","मेरा घर","my house"],["s","म्हारी किताब","मेरी किताब","my book"],["s","म्हाने खबर कोनी।","मुझे पता नहीं है।","I do not know."],["s","थूं कठै है?","तुम कहाँ हो?","Where are you?"],["s","थूं कद आवै?","तुम कब आओगे/आते हो?","When will you come?"],["s","थूं क्यूं हंसै?","तुम क्यों हँस रहे हो?","Why are you laughing?"],["s","म्हूं जाऊँ सूं।","मैं जाता/जाती हूँ।","I go / I am going."],["s","थूं जावै है।","तुम जाते हो।","You go."],["s","आप पधारो सा।","आप आइए।","Please come."],["s","घर में","घर के अंदर","in the house"],["s","सारो काम","अच्छा काम","good work"],["s","राम-राम सा! कसा हो?","नमस्ते! कैसे हैं?","Hello! How are you?"],["s","म्हूं ठीक सूं, थां बतावो।","मैं ठीक हूँ, आप बताइए।","I am fine; how about you?"],["s","म्हूं भी बढ़िया सूं।","मैं भी अच्छा हूँ।","I am good too."],["s","घर में सब ठीक है?","घर में सब ठीक है?","Is everything okay at home?"],["s","हां सा, सब ठीक है।","हाँ, सब ठीक है।","Yes, everything is fine."],["s","भाया, ई रोटली किणी री है?","भाई, यह रोटी कितने की है?","Brother, how much is this flatbread?"],["s","दस रुपया री।","दस रुपये की।","Ten rupees."],["s","थोड़ो कम करो सा।","थोड़ा कम कीजिए।","Please reduce it a little."],["s","ठीक है, आठ रुपया दे दो।","ठीक है, आठ रुपये दे दीजिए।","Alright, give eight rupees."],["s","ल्यो, ई लो।","लीजिए, यह लीजिए।","Here you go."],["s","बस अड्डो कठै है?","बस अड्डा कहाँ है?","Where is the bus station?"],["s","सीधो जावो, पाछै दायां मुड़जो।","सीधे जाइए, फिर दाएँ मुड़िए।","Go straight, then turn right."],["s","कितरी दूर है?","कितनी दूर है?","How far is it?"],["s","दस मिनट री चाल है।","दस मिनट की पैदल दूरी है।","It is a ten-minute walk."],["s","घणो आभार सा।","बहुत धन्यवाद।","Thank you very much."]];

  // matching key: ignore punctuation, case, nukta, chandrabindu vs anusvara, brackets
  function mKey(s) {
    return s.normalize("NFD").toLowerCase()
      .replace(/[‌‍़]/g, "").replace(/ँ/g, "ं")
      .replace(/\([^)]*\)/g, " ").replace(/[।॥.,!?;:"'“”‘’\-–—]/g, " ")
      .replace(/\s+/g, " ").trim();
  }
  // "रहा/रही" and "A / B" both list alternatives; every one of them should match
  function variants(s) {
    const out = [s];
    s.split(/\s+\/\s+|;\s*/).forEach(part => {
      let acc = [""];
      part.split(/(\s+)/).forEach(tok => {
        const opts = /\S\/\S/.test(tok) ? tok.split("/") : [tok];
        acc = acc.flatMap(a => opts.map(o => a + o));
      });
      out.push(...acc);
    });
    return out;
  }
  // first alternative, brackets dropped, end punctuation kept
  function pickFirst(s) {
    const end = (s.match(/[।.!?]$/) || [""])[0];
    let t = s.replace(/\([^)]*\)/g, "").split(/\s+\/\s+|;\s*/)[0].replace(/(\S+)\/\S+/g, "$1").trim();
    if (end && !/[।.!?]$/.test(t)) t += end;
    return t;
  }
  const MWR_INDEX = { mwr: new Map(), hi: new Map(), en: new Map() };
  MWR_DATA.forEach(([kind, mwr, hi, en]) => {
    const row = { word: kind === "v", mwr, hi, en };
    [["mwr", mwr], ["hi", hi], ["en", en]].forEach(([col, val]) => {
      if (!val) return;
      variants(val).forEach(v => { const k = mKey(v); if (k && !MWR_INDEX[col].has(k)) MWR_INDEX[col].set(k, row); });
    });
  });

  // Hindi words Google often leaves in its Marwadi output, swapped for the dataset's Marwadi word.
  // Only words whose meaning does not change with gender or word order.
  const MWR_GLOSS = {
    "पानी": "पाणी", "बहुत": "घणो", "क्या": "काई", "कौन": "कुण", "कहाँ": "कठै", "कहां": "कठै",
    "कब": "कद", "क्यों": "क्यूं", "मैं": "म्हूं", "मेरा": "म्हारो", "मेरी": "म्हारी", "तुम्हारा": "थारो",
    "रोटी": "रोटली", "शाम": "सांझ", "सुबह": "सवेर", "रास्ता": "रस्तो", "बच्चा": "बाळक", "दोस्त": "मित्र"
  };
  const glossMarwadi = (s) => s.replace(/[ऀ-ॿ]+/g, w => MWR_GLOSS[w] || w);

  async function googleTo(text, from, tl, signal) {
    if (tl === "hinglish") {
      const r = await translateChunks(text, from, "hi", signal);
      return { text: tidyRoman(r.roman), deva: r.text, detected: r.detected };
    }
    const r = await translateChunks(text, from, tl, signal);
    return { text: tl === "mwr" ? glossMarwadi(r.text) : r.text, detected: r.detected };
  }

  async function viaDataset(source, from, tl, signal) {
    const cols = from === "auto" ? ["mwr", "hi", "en"] : (MWR_INDEX[from] ? [from] : []);
    if (!cols.length || !(tl === "mwr" || from === "mwr" || from === "auto")) return null;

    const find = (p) => {
      for (const c of cols) {
        const row = MWR_INDEX[c].get(mKey(p));
        // "traditional greeting" / "honorific particle" describe a word, they are not its English translation
        if (row && !(tl === "en" && row.word && /greeting|particle/.test(row.en))) return { row, col: c };
      }
      return null;
    };
    // the whole text as one dataset entry first (multi-sentence lines like "राम-राम सा! कसा हो?"), then sentence by sentence
    const whole = find(source);
    const parts = whole ? [source] : (source.match(/[^।॥.!?\n]*[।॥.!?]+[ \t]*|[^।॥.!?\n]+|\n+/g) || [source]);
    const hits = whole ? [whole] : parts.map(p => (p.trim() ? find(p) : null));
    if (!hits.some(Boolean)) return null;
    // with auto-detect, only step in when the text really is Marwadi (or Marwadi is the target)
    if (from === "auto" && tl !== "mwr" && !hits.some(h => h && h.col === "mwr")) return null;

    let text = "", deva = "", used = 0, detected = null, buffer = "";
    const flush = async () => {
      if (!mKey(buffer)) { text += buffer; deva += buffer; buffer = ""; return; }
      const tail = buffer.match(/\s*$/)[0];
      const g = await googleTo(buffer.trim(), from, tl, signal);
      if (!detected && g.detected) detected = g.detected;
      text += g.text + tail; deva += (g.deva || g.text) + tail;
      buffer = "";
    };
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], h = hits[i];
      if (!h) { buffer += p; continue; }
      await flush();
      used++;
      if (!detected) detected = h.col;
      const tail = p.match(/\s*$/)[0];
      if (tl === h.col) { text += p; deva += p; continue; }
      if (tl === "mwr" || tl === "hi" || tl === "en") {
        const t = pickFirst(h.row[tl]) + tail;
        text += t; deva += t;
        continue;
      }
      // Sanskrit, Marathi, Hinglish: translate the dataset's clean Hindi instead of the raw input
      const g = await googleTo(pickFirst(h.row.hi), "hi", tl, signal);
      text += g.text + tail; deva += (g.deva || g.text) + tail;
    }
    await flush();
    return { text: text.trim(), deva: deva.trim(), detected, fromDataset: used, sentences: parts.filter(p => mKey(p)).length };
  }

  function setBusy(on) {
    desk.classList.toggle("busy", on);
    out.setAttribute("aria-busy", on);
  }

  async function translate() {
    clearTimeout(debounceId);
    const text = src.value.trim();
    if (!text) { resetOutput(); return; }
    if (src.value.length > MAX) { resetOutput(); showError("Text 5,000 aksharon se lamba hai. Thoda chhota kijiye."); return; }

    // English chosen but the text is Devanagari: translating it "as English" gives garbage.
    const letters = text.replace(/[\s\d\p{P}\p{S}]/gu, "");
    const deva = (letters.match(/[ऀ-ॿ]/g) || []).length;
    if ((state.from === "en" || state.from === "hinglish") && letters.length && deva / letters.length > 0.5) {
      state.from = "auto";
      state.detected = null;
      renderChips();
      saveState();
      toast("Text Devanagari mein hai, isliye bhasha apne aap pehchani ja rahi hai");
    } else if ((state.from === "sa" || state.from === "mr" || state.from === "mwr") && isLatin(text)) {
      // Google needs these in Devanagari; Roman text is almost always English or Hinglish
      state.from = "auto";
      state.detected = null;
      renderChips();
      saveState();
      toast("Text Roman mein hai, isliye bhasha apne aap pehchani ja rahi hai");
    } else if (state.from === "hi" && isLatin(text)) {
      // Hindi typed in Roman letters is Hinglish; sending it to Google as Hindi gives nonsense
      const roman = looksHinglish(text);
      state.from = roman ? "hinglish" : "auto";
      state.detected = null;
      if (state.to === state.from) state.to = "hi";
      renderChips();
      saveState();
      toast(roman ? "Text Roman mein hai, isliye ise Hinglish maana gaya"
        : "Text Roman mein hai, isliye bhasha apne aap pehchani ja rahi hai");
    }

    if (controller) controller.abort();
    controller = new AbortController();
    const my = ++reqId;
    checkBtn.disabled = true; // the answer on screen is about to be replaced
    closeCheck();
    setBusy(true);
    goBtn.disabled = true;
    fallback.used = fallback.approx = fallback.noRoman = false;

    try {
      const res = await translateText(text, state.from, state.to, controller.signal);
      if (my !== reqId) return;
      if (state.from === "auto") state.detected = res.detected;
      renderChips();

      out.classList.remove("placeholder", "error");
      out.textContent = res.text;
      state.result = res.text;
      state.resultDeva = res.deva || "";
      state.resultFor = text;
      state.resultTo = state.to;
      setResultButtons(true);

      const realFrom = state.from === "auto" ? res.detected : state.from;
      const tags = [];
      if (realFrom === state.to) {
        tags.push("Source aur target bhasha ek hi hai");
      } else {
        if (state.from === "auto" && realFrom && !LANGS[realFrom]) tags.push("Pehchani gayi bhasha: " + realFrom);
        else if (res.fromDataset) tags.push((res.sentences > 1
          ? res.sentences + " mein se " + res.fromDataset + " vakya Marwadi dataset se"
          : "Marwadi dataset se") + " (unverified)");
        else tags.push(res.text.length.toLocaleString("en-IN") + " akshar");
        if ([realFrom, state.to].some(c => c === "mwr" || c === "sa") && !(res.fromDataset && res.fromDataset === res.sentences)) tags.push("beta");
        if (fallback.used) tags.push("backup service se");
        if (fallback.used && fallback.approx) tags.push("Marwadi ki jagah Hindi jaisa jawab");
        if (fallback.noRoman && state.to === "hinglish") tags.push("Hinglish spelling apne aap bani hai");
      }
      outMeta.textContent = tags.join(" · ");
      addHistory({ from: realFrom || state.from, to: state.to, src: text, out: res.text });
    } catch (err) {
      if (err.name === "AbortError" || my !== reqId) return;
      showError(err.translit
        ? "Hinglish ko Hindi akshar mein badalne wali service abhi jawab nahi de rahi. Kuch der baad dobara try kijiye, ya text Devanagari (हिंदी) mein likhiye."
        : navigator.onLine === false
        ? "Internet band hai. Connection jod kar dobara “Translate karein” dabaiye."
        : /429|WARNING/.test(err.message)
        ? "Free translation service ki abhi ki limit poori ho gayi hai. Kuch der baad ya doosre network se dobara try kijiye."
        : "Translation service se jawab nahi aaya. Kuch second baad dobara “Translate karein” dabaiye.");
    } finally {
      if (my === reqId) { setBusy(false); goBtn.disabled = false; }
    }
  }

  function showError(msg) {
    out.classList.remove("placeholder");
    out.classList.add("error");
    out.textContent = msg;
    outMeta.textContent = "";
    state.result = "";
    setResultButtons(false);
  }
  function resetOutput() {
    if (controller) controller.abort();
    reqId++;
    setBusy(false);
    goBtn.disabled = false;
    out.className = "output placeholder";
    out.textContent = "Translation yahan dikhega";
    outMeta.textContent = "";
    state.result = "";
    state.detected = null;
    setResultButtons(false);
    closeCheck();
    renderChips();
  }
  function setResultButtons(on) {
    // the text being read out is gone: stop, or the disabled button could not stop it
    if (canSpeak && (speakingBtn === speakBtn || (!on && !src.value.trim() && speakingBtn))) stopSpeaking();
    copyBtn.disabled = speakBtn.disabled = checkBtn.disabled = !on;
  }

  /* ---------------- back-translation check ---------------- */
  function normalise(s) {
    return s.toLowerCase().replace(/[‌‍]/g, "").replace(/[।॥.,!?;:"'“”‘’()\-–—]/g, " ").split(/\s+/).filter(Boolean);
  }
  // Hinglish has no fixed spelling (hoon/hun, yog/yoga), so compare its consonant skeletons
  const skeleton = (w) => w.replace(/(.)\1+/g, "$1").replace(/(?!^)[aeiou]/g, "") || w;
  function overlap(a, b, hinglish) {
    let A = normalise(a), B = normalise(b);
    if (hinglish) { A = A.map(skeleton); B = B.map(skeleton); }
    if (!A.length || !B.length) return 0;
    const bag = new Map();
    B.forEach(w => bag.set(w, (bag.get(w) || 0) + 1));
    let hit = 0;
    A.forEach(w => { const n = bag.get(w); if (n) { hit++; bag.set(w, n - 1); } });
    return Math.round((2 * hit / (A.length + B.length)) * 100);
  }
  async function backCheck() {
    if (!state.result) return;
    const back = state.from === "auto" ? state.detected : state.from;
    if (!LANGS[back] || back === state.to) { toast("Check ke liye pehle source bhasha chuniye"); return; }
    if (controller) controller.abort();
    controller = new AbortController();
    const my = ++reqId;
    goBtn.disabled = false;
    setBusy(true);
    checkBtn.disabled = true;
    try {
      const res = await translateText(state.result, state.to, back, controller.signal);
      if (my !== reqId) return;
      const score = overlap(state.resultFor, res.text, back === "hinglish");
      checkHead.textContent = nameOf(state.to) + " se wapas " + nameOf(back) + " mein";
      checkText.textContent = res.text;
      checkText.lang = LANGS[back].htmlLang;
      checkHint.textContent = "";
      const m = document.createElement("span");
      m.className = "match";
      m.textContent = score + "% shabd milte hain. ";
      checkHint.append(m, document.createTextNode(
        score >= 70 ? "Matlab lagbhag wahi hai."
        : score >= 40 ? "Kuch shabd badle hain, matlab shayad wahi hai. Upar apna text isse mila kar padhiye."
        : "Matlab badal sakta hai. Vakya chhote aur seedhe karke dobara translate kijiye."));
      openCheck();
    } catch (err) {
      if (err.name !== "AbortError") toast("Check nahi ho paya, dobara dabaiye");
    } finally {
      if (my === reqId) { setBusy(false); checkBtn.disabled = !state.result; }
    }
  }
  function openCheck() { check.classList.add("open"); check.setAttribute("aria-hidden", "false"); }
  function closeCheck() { check.classList.remove("open"); check.setAttribute("aria-hidden", "true"); }

  /* ---------------- speech ---------------- */
  const canSpeak = "speechSynthesis" in window;
  let speakingBtn = null, speakTurn = 0, speakQueue = [];
  function voiceFor(langTag) {
    const voices = speechSynthesis.getVoices();
    const base = langTag.split("-")[0];
    return voices.find(v => v.lang.replace("_", "-") === langTag)
      || voices.find(v => v.lang.toLowerCase().startsWith(base))
      || (base !== "en" ? voices.find(v => v.lang.toLowerCase().startsWith("hi")) : null);
  }
  function stopSpeaking() {
    speakTurn++;
    speechSynthesis.cancel();
    if (speakingBtn) {
      speakingBtn.classList.remove("on", "speaking");
      speakingBtn.dataset.tip = "Suniye";
    }
    speakingBtn = null;
  }
  function speak(text, code, btn) {
    if (!canSpeak || !text) return;
    if (speakingBtn === btn) { stopSpeaking(); return; }
    stopSpeaking();
    const tag = LANGS[code] ? LANGS[code].speech : "hi-IN";
    const v = voiceFor(tag);
    if (!v && code !== "en") toast("Is device par is bhasha ki awaaz nahi mili");
    speakingBtn = btn;
    btn.classList.add("on", "speaking");
    btn.dataset.tip = "Rokiye";
    // Chrome goes silent partway through long text, so it is read in short pieces
    const turn = ++speakTurn;
    speakQueue = pieces(text, 180).map(part => {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = tag;
      if (v) u.voice = v;
      u.rate = 0.95;
      u.onerror = () => { if (turn === speakTurn) stopSpeaking(); };
      return u;
    });
    speakQueue[speakQueue.length - 1].onend = speakQueue[0].onerror;
    speakQueue.forEach(u => speechSynthesis.speak(u));
  }
  if (!canSpeak) { speakBtn.hidden = true; speakSrcBtn.hidden = true; }
  else speechSynthesis.getVoices();

  /* ---------------- clipboard ---------------- */
  let copyReset = 0;
  const touch = matchMedia("(pointer: coarse)").matches;
  async function copy() {
    if (!state.result) return;
    try {
      await navigator.clipboard.writeText(state.result);
    } catch {
      const t = document.createElement("textarea");
      t.value = state.result; document.body.append(t); t.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}
      t.remove();
      if (!ok) { toast(touch ? "Copy nahi ho paya. Text ko daba kar rakhiye, phir Copy chuniye." : "Copy nahi ho paya. Text select karke Ctrl + C dabaiye."); return; }
    }
    copyBtn.classList.add("on");
    copyBtn.dataset.tip = "Copy ho gaya";
    toast("Translation copy ho gaya");
    clearTimeout(copyReset);
    copyReset = setTimeout(() => { copyBtn.classList.remove("on"); copyBtn.dataset.tip = "Copy"; }, 1600);
  }
  async function paste() {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) { toast("Clipboard khaali hai"); return; }
      src.value = t.slice(0, MAX);
      updateCount();
      src.focus();
      if (t.length > MAX) toast("Text lamba tha, sirf pehle 5,000 akshar liye gaye");
      translate();
    } catch {
      toast(touch ? "Box ko daba kar rakhiye, phir Paste chuniye" : "Paste karne ke liye Ctrl + V dabaiye");
      src.focus();
    }
  }

  /* ---------------- history ---------------- */
  function addHistory(item) {
    // drop exact repeats, and treat a still-being-typed sentence as one entry
    const h = state.history.filter(x => !(x.src === item.src && x.to === item.to));
    const top = h[0];
    if (top && top.to === item.to && top.from === item.from &&
        (item.src.startsWith(top.src) || top.src.startsWith(item.src))) h[0] = item;
    else h.unshift(item);
    state.history = h.slice(0, 12);
    saveState();
    renderHistory();
  }
  function renderHistory() {
    histList.textContent = "";
    state.history.forEach(item => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "hist-item";
      const pair = document.createElement("span");
      pair.className = "hist-pair";
      pair.textContent = nameOf(item.from) + " se " + nameOf(item.to);
      const s = document.createElement("span"); s.className = "hist-src"; s.textContent = item.src;
      const o = document.createElement("span"); o.className = "hist-out"; o.textContent = item.out;
      if (LANGS[item.to]) o.lang = LANGS[item.to].htmlLang;
      b.append(pair, s, o);
      b.addEventListener("click", () => {
        state.from = LANGS[item.from] ? item.from : "auto";
        state.to = item.to;
        if (state.from === state.to) state.from = "auto";
        state.detected = null;
        src.value = item.src;
        updateCount();
        renderChips();
        saveState();
        translate();
        desk.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
      });
      li.append(b);
      histList.append(li);
    });
    const empty = state.history.length === 0;
    histEmpty.hidden = !empty;
    clearHistBtn.hidden = empty;
  }

  /* ---------------- tooltips: instant after the first one ---------------- */
  let warmT = 0, coolT = 0;
  document.querySelectorAll(".icon-btn[data-tip]").forEach(b => {
    b.addEventListener("pointerenter", e => {
      if (e.pointerType !== "mouse") return;
      clearTimeout(coolT);
      warmT = setTimeout(() => document.body.classList.add("tip-warm"), 450);
    });
    b.addEventListener("pointerleave", () => {
      clearTimeout(warmT);
      coolT = setTimeout(() => document.body.classList.remove("tip-warm"), 500);
    });
  });

  /* ---------------- misc ---------------- */
  function updateCount() {
    const n = src.value.length;
    count.textContent = n.toLocaleString("en-IN") + " / " + MAX.toLocaleString("en-IN");
    count.classList.toggle("over", n > MAX);
    clearBtn.classList.toggle("show", n > 0);
    speakSrcBtn.disabled = n === 0;
  }
  let toastId = 0;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastId);
    toastId = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }
  function loadState() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE));
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  }
  function saveState() {
    try { localStorage.setItem(STORE, JSON.stringify({ from: state.from, to: state.to, history: state.history })); } catch {}
  }

  /* ---------------- events ---------------- */
  src.addEventListener("input", () => {
    updateCount();
    clearTimeout(debounceId);
    if (!src.value.trim()) { resetOutput(); return; }
    // text changed mid-request: drop that answer, or it would show (and be saved) under the new text
    if (desk.classList.contains("busy")) {
      controller.abort();
      reqId++;
      setBusy(false);
      goBtn.disabled = false;
    }
    debounceId = setTimeout(translate, 650);
  });
  src.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); translate(); }
  });
  goBtn.addEventListener("click", () => {
    if (!src.value.trim()) { src.focus(); toast("Pehle kuch likhiye"); return; }
    translate();
  });
  swapBtn.addEventListener("click", swap);
  clearBtn.addEventListener("click", () => { src.value = ""; updateCount(); resetOutput(); src.focus(); });
  pasteBtn.addEventListener("click", paste);
  copyBtn.addEventListener("click", copy);
  checkBtn.addEventListener("click", backCheck);
  // Hindi voices read Devanagari far better than Roman, so Hinglish is spoken from its Devanagari form
  speakBtn.addEventListener("click", () => speak(state.to === "hinglish" && state.resultDeva ? state.resultDeva : state.result, state.to, speakBtn));
  speakSrcBtn.addEventListener("click", async () => {
    const text = src.value.trim();
    const code = state.from === "auto" ? (state.detected || (/[ऀ-ॿ]/.test(text) ? "hi" : "en")) : state.from;
    if (code === "hinglish" && speakingBtn !== speakSrcBtn) {
      try { speak(await toDevanagari(text), code, speakSrcBtn); } catch { speak(text, "en", speakSrcBtn); }
    } else speak(text, code, speakSrcBtn);
  });
  clearHistBtn.addEventListener("click", () => { state.history = []; saveState(); renderHistory(); toast("Pichhle translation hata diye"); });
  window.addEventListener("beforeunload", () => { if (canSpeak) speechSynthesis.cancel(); });

  /* ---------------- 3D hero: the logo flower in glazed pottery ----------------
     Five petals = five languages, the centre bead = Hinglish. The chosen output language turns to
     the top and is glazed turmeric; clicking a petal chooses that language (the chips below do the
     same for keyboard and screen readers). The page scrolls through a 3D stepwell around it. Loaded last, from one pinned Three.js file in vendor/, cut down to the parts used here. Without WebGL
     or on data saver a flat drawing is shown. Still when "reduce motion" is on, paused off screen. */
  const THREE_URL = "./vendor/three-0.170.0.custom.min.js";
  const GLYPH_FONT = "'Tiro Devanagari Sanskrit', 'Noto Serif Devanagari', serif";
  function startHero3D() {
    const host = $("hero3d");
    const flat = () => host.classList.add("flat");
    if (navigator.connection && navigator.connection.saveData) return flat();
    // no graphics chip: software drawing would freeze the page, so do not even download the 3D
    const probe = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!probe) return flat();
    const card = probe.getExtension("WEBGL_debug_renderer_info");
    if (card && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(probe.getParameter(card.UNMASKED_RENDERER_WEBGL))) return flat();
    const lose = probe.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    // the 3D letters are drawn with the page font: wait for it, but not forever
    const font = document.fonts && Promise.race([document.fonts.load("100px " + GLYPH_FONT, "हसंममाAHi"), new Promise(r => setTimeout(r, 5000))]).catch(() => {});
    Promise.all([import(THREE_URL), font])
      .then(([THREE]) => buildHero3D(THREE, host))
      .catch(() => { const c = $("world"); if (c) c.remove(); flat(); });
  }

  // Outline of a piece of text as closed loops of points (marching squares over the drawn glyph),
  // so letters can be real raised 3D shapes without shipping a font file.
  function traceText(text) {
    const N = 240;
    const c = document.createElement("canvas");
    c.width = c.height = N;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.font = "150px " + GLYPH_FONT;
    x.textAlign = "center";
    const m = x.measureText(text);
    const w = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const k = Math.min(1, (N - 12) / Math.max(w, h));
    x.translate(N / 2, N / 2);
    x.scale(k, k);
    x.fillText(text, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
    const px = x.getImageData(0, 0, N, N).data;
    const a = (i, j) => px[(j * N + i) * 4 + 3] / 255;
    const LINKS = [[], ["LT"], ["TR"], ["LR"], ["RB"], ["LT", "RB"], ["TB"], ["LB"], ["BL"], ["BT"], ["TR", "BL"], ["BR"], ["RL"], ["RT"], ["TL"], []];
    const next = new Map(), pts = new Map();
    const mix = (p, q) => (0.5 - p) / (q - p);
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const tl = a(i, j), tr = a(i + 1, j), br = a(i + 1, j + 1), bl = a(i, j + 1);
      const links = LINKS[(tl > 0.5) | (tr > 0.5) << 1 | (br > 0.5) << 2 | (bl > 0.5) << 3];
      const edge = (e) => {
        const id = e === "T" ? (j * N + i) * 2 : e === "B" ? ((j + 1) * N + i) * 2 : e === "L" ? (j * N + i) * 2 + 1 : (j * N + i + 1) * 2 + 1;
        if (!pts.has(id)) pts.set(id, e === "T" ? [i + mix(tl, tr), j] : e === "B" ? [i + mix(bl, br), j + 1] : e === "L" ? [i, j + mix(tl, bl)] : [i + 1, j + mix(tr, br)]);
        return id;
      };
      for (const l of links) next.set(edge(l[0]), edge(l[1]));
    }
    // drop points that lie on a nearly straight run
    const thin = (p, eps) => {
      if (p.length < 3) return p;
      const [ax, ay] = p[0], [bx, by] = p[p.length - 1], len = Math.hypot(bx - ax, by - ay) || 1;
      let far = 0, at = 0;
      for (let i = 1; i < p.length - 1; i++) {
        const d = Math.abs((bx - ax) * (p[i][1] - ay) - (by - ay) * (p[i][0] - ax)) / len;
        if (d > far) { far = d; at = i; }
      }
      return far <= eps ? [p[0], p[p.length - 1]] : thin(p.slice(0, at + 1), eps).slice(0, -1).concat(thin(p.slice(at), eps));
    };
    const loops = [];
    while (next.size) {
      const loop = [];
      let id = next.keys().next().value;
      while (next.has(id)) { loop.push(pts.get(id)); const n = next.get(id); next.delete(id); id = n; }
      if (loop.length < 12) continue;
      const half = loop.length >> 1;
      loops.push(thin(loop.slice(0, half + 1), 0.22).slice(0, -1).concat(thin(loop.slice(half).concat([loop[0]]), 0.22).slice(0, -1))
        .map(([u, v]) => [(u - N / 2) / N, (N / 2 - v) / N]));
    }
    return loops;
  }

  function step3(v) { return v * v * (3 - 2 * v); }

  /* The world behind the page: a blue-city stepwell. Scrolling walks the camera from the rim down to
     the water. Everything is generated here (no model files). The architecture never moves, so its
     shadows are drawn once; each frame only moves the camera, flower, petals, lamps and water. */
  async function buildHero3D(THREE, host) {
    const canvas = document.createElement("canvas");
    canvas.id = "world";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
    const small = innerWidth < 760;
    const breathe = () => new Promise(r => setTimeout(r)); // keep typing responsive while building
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    let dpr = Math.min(devicePixelRatio || 1, small ? 1.5 : 1.75);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, 1, 0.5, 90);
    let seed = 11;
    const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (seed - 1) / 2147483646 * (b - a); };
    const NEEL = new THREE.Color(0x1F2B6C), HALDI = new THREE.Color(0xE9A414), CREAM = new THREE.Color(0xF7F4EA);

    // ---- sky, light, reflections
    const paint = (w, h, draw) => {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      draw(c.getContext("2d"), w, h);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    scene.background = paint(4, 512, (x, w, h) => {
      const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#c3d3fa"); g.addColorStop(0.3, "#e6ecfc"); g.addColorStop(0.5, "#fdf0d9");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    });
    scene.fog = new THREE.Fog(0xe9edfa, 20, 75);
    const studio = new THREE.Scene();
    studio.background = new THREE.Color(0x8f9bc8);
    const panel = (color, power, w, h, x, y, z) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
      p.position.set(x, y, z);
      p.lookAt(0, 0, 0);
      studio.add(p);
    };
    panel(0xffffff, 9, 5, 3, -4, 8, 4);
    panel(0xffffff, 4, 2, 6, 7, 1, 4);
    panel(0xffd58a, 3, 5, 2, 2, -7, 3);
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(studio, 0.03).texture;
    pmrem.dispose();
    scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x6f8ff0, 1.7));
    const sun = new THREE.DirectionalLight(0xfff1dc, 3.3);
    sun.position.set(-17, 24, 13);
    sun.castShadow = true;
    sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.05;
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 22, bottom: -22, near: 1, far: 75 });
    scene.add(sun);

    await breathe();
    // ---- batches: many copies of one shape in a single draw call
    const dummy = new THREE.Object3D(), world = new THREE.Group();
    scene.add(world);
    function batch(geometry, material, items, shadow = true) {
      const mesh = new THREE.InstancedMesh(geometry, material, items.length);
      items.forEach((o, i) => {
        dummy.position.set(...o.p);
        dummy.rotation.set(0, o.ry || 0, 0);
        dummy.scale.set(...(o.s || [1, 1, 1]));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, o.c || CREAM);
      });
      mesh.castShadow = mesh.receiveShadow = shadow;
      world.add(mesh);
      return mesh;
    }
    const plaster = new THREE.MeshLambertMaterial();
    const PALE = new THREE.Color(0xf3f6ff), BLUE = new THREE.Color(0x5f8af5);
    const wash = (deep) => PALE.clone().lerp(BLUE, Math.min(1, Math.max(0, deep + rnd(-0.07, 0.07))));

    // ---- stepwell
    const TIERS = 6, H = 1.7, WATER = -TIERS * H - 0.35, hw = (k) => 15 - 1.5 * k;
    const boxes = [];
    // the same piece on the back, left and right walls: `along` the wall, `out` from the centre
    const walls = (along, y, out, w, h, d, c) => {
      boxes.push({ p: [along, y, -out], s: [w, h, d], c });
      boxes.push({ p: [-out, y, -along], s: [w, h, d], ry: Math.PI / 2, c });
      boxes.push({ p: [out, y, along], s: [w, h, d], ry: Math.PI / 2, c });
    };
    walls(0, -1, 30, 90, 2, 30, PALE.clone().lerp(BLUE, 0.1)); // ground around the rim
    walls(0, 0.12, 15.25, 31, 0.24, 0.5, PALE);                 // kerb
    for (let k = 0; k < TIERS; k++) {
      const top = -(k + 1) * H, deep = 0.12 + k * 0.13;
      walls(0, (top + WATER) / 2, hw(k) - 0.75, 2 * hw(k), top - WATER, 1.5, wash(deep)); // down to the water line, so the mirrored copy meets it
      const W = 2.6, n = Math.floor(2 * hw(k + 1) / W), L = 5;
      for (let u = 0; u < n; u++) for (let i = 0; i < L; i++) {
        const c = wash(deep + 0.12 - i * 0.05);
        walls((u - (n - 1) / 2) * W, top + (i + 0.5) * H / L, hw(k) - 0.38, W * (L - i) / L * 0.97, H / L, 0.76, c);
      }
    }
    await breathe();
    // ---- arcade with cusped arches, roof line
    const bay = 3.4, aw = 1.2, spring = 2.5, rise = 1.35;
    const arch = new THREE.Shape();
    arch.moveTo(-bay / 2, 0); arch.lineTo(-aw, 0); arch.lineTo(-aw, spring);
    const cusp = (j) => [-aw + 2 * aw * j / 6, spring + rise * Math.pow(Math.sin(Math.PI * j / 6), 0.8)];
    for (let j = 1; j <= 6; j++) {
      const [ax, ay] = cusp(j - 1), [bx, by] = cusp(j), mx = (ax + bx) / 2, my = (ay + by) / 2, l = Math.hypot(mx, my - spring + 0.3);
      arch.quadraticCurveTo(mx + mx / l * 0.24, my + (my - spring + 0.3) / l * 0.24, bx, by);
    }
    arch.lineTo(aw, 0); arch.lineTo(bay / 2, 0); arch.lineTo(bay / 2, 4.7); arch.lineTo(-bay / 2, 4.7);
    const arches = [];
    for (let i = -5; i <= 5; i++) {
      arches.push({ p: [i * bay, 0, -18], c: wash(0.08) });
      if (i > -5 && i < 5) {
        arches.push({ p: [-18, 0, -i * bay], ry: Math.PI / 2, c: wash(0.12) });
        arches.push({ p: [18, 0, i * bay], ry: -Math.PI / 2, c: wash(0.12) });
      }
    }
    batch(new THREE.ExtrudeGeometry(arch, { depth: 0.7, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2, curveSegments: 6 }), plaster, arches);
    walls(0, 2.3, 21, 40, 4.6, 0.4, PALE.clone().lerp(BLUE, 0.55));   // shaded wall behind the arches
    walls(0, 4.85, 19.2, 41, 0.35, 4.4, PALE);                       // roof
    walls(0, 5.25, 17.5, 38, 0.5, 0.25, PALE.clone().lerp(BLUE, 0.2)); // parapet
    await breathe();
    // ---- chhatris: columns, eave, onion dome, turmeric finial
    const domes = [], columns = [], eaves = [], finials = [];
    [[0, -19, 1.55], [-10.2, -19, 1], [10.2, -19, 1], [-19, -4, 1], [19, -4, 1], [-18.6, -18.6, 1.15], [18.6, -18.6, 1.15]].forEach(([x, z, s]) => {
      const y = 5;
      for (let i = 0; i < 8; i++) columns.push({ p: [x + Math.cos(i * Math.PI / 4) * 1.15 * s, y + 0.9 * s, z + Math.sin(i * Math.PI / 4) * 1.15 * s], s: [s, s, s], c: PALE });
      eaves.push({ p: [x, y + 1.85 * s, z], s: [s, s, s], c: PALE }, { p: [x, y + 0.05, z], s: [s, s, s], c: PALE });
      domes.push({ p: [x, y + 1.95 * s, z], s: [s, s, s], c: BLUE.clone().lerp(NEEL, 0.35) });
      finials.push({ p: [x, y + 4.05 * s, z], s: [s, s, s], c: HALDI });
    });
    const lathe = (pts, seg = 32) => new THREE.LatheGeometry(new THREE.CatmullRomCurve3(pts.map(([r, y]) => new THREE.Vector3(r, y, 0))).getPoints(pts.length * 5).map(v => new THREE.Vector2(Math.max(0, v.x), v.y)), seg);
    const shiny = new THREE.MeshStandardMaterial({ roughness: 0.32, side: THREE.DoubleSide });
    batch(new THREE.CylinderGeometry(0.09, 0.12, 1.8, 10), plaster, columns);
    await breathe();
    batch(new THREE.CylinderGeometry(1.55, 1.75, 0.14, 32), plaster, eaves);
    await breathe();
    batch(lathe([[1.2, 0], [1.34, 0.3], [1.28, 0.75], [1.0, 1.2], [0.55, 1.6], [0.2, 1.85], [0.05, 2.05], [0, 2.1]]), shiny, domes);
    await breathe();
    batch(lathe([[0, -0.1], [0.16, 0.02], [0.05, 0.16], [0.11, 0.28], [0.03, 0.42], [0, 0.7]], 14), shiny, finials);
    await breathe();
    batch(new THREE.BoxGeometry(1, 1, 1), plaster, boxes);
    await breathe();

    // ---- painted blue pottery
    const glazed = (extra) => new THREE.MeshPhysicalMaterial({ roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, ...extra });
    const pattern = paint(1024, 512, (x, w, h) => {
      x.fillStyle = "#f7f4ea"; x.fillRect(0, 0, w, h);
      x.fillStyle = "#1F2B6C";
      [[0, 170], [200, 8], [222, 22], [446, 10], [468, 44]].forEach(([y, t]) => x.fillRect(0, y, w, t));
      for (let i = 0; i < 8; i++) {
        const cx = i * 128 + 64, cy = 345;
        x.fillStyle = i % 2 ? "#3f66d0" : "#1F2B6C";
        for (let p = 0; p < 8; p++) { x.save(); x.translate(cx, cy); x.rotate(p * Math.PI / 4); x.beginPath(); x.ellipse(0, -34, 13, 27, 0, 0, 7); x.fill(); x.restore(); }
        x.fillStyle = "#E9A414"; x.beginPath(); x.arc(cx, cy, 14, 0, 7); x.fill();
        x.fillStyle = "#3f66d0";
        for (const [dx, dy] of [[64, -62], [64, 62], [64, 0]]) { x.beginPath(); x.arc(cx + dx, cy + dy, 9, 0, 7); x.fill(); }
      }
    });
    await breathe();
    const ledge = (k) => -(k + 1) * H, rim = (k) => hw(k + 1) + 0.36;
    batch(lathe([[0, 0], [0.42, 0], [0.5, 0.08], [0.86, 0.6], [0.9, 1.0], [0.62, 1.5], [0.3, 1.78], [0.3, 2.0], [0.46, 2.2], [0.4, 2.2], [0.24, 2.0], [0.2, 1.7]], 40), glazed({ map: pattern, side: THREE.DoubleSide }), [
      { p: [-7.6, 0.24, -15.9], s: [0.95, 0.95, 0.95] }, { p: [7.6, 0.24, -15.9], s: [0.95, 0.95, 0.95] },
      { p: [-rim(1) + 0.1, ledge(1), -8.5], s: [0.7, 0.8, 0.7] }, { p: [rim(1) - 0.1, ledge(1), -6], s: [0.7, 0.8, 0.7] },
      { p: [5.4, ledge(3), -rim(3)], s: [0.6, 0.62, 0.6] }, { p: [-5.4, ledge(3), -rim(3)], s: [0.6, 0.62, 0.6] },
      { p: [-rim(4), ledge(4), 1.2], s: [0.62, 0.7, 0.62] }, { p: [rim(4), ledge(4), 0.4], s: [0.62, 0.7, 0.62] }
    ]);

    // ---- letters: solid shapes made from the page's own font
    function letter(text, size, depth = 0.07, bevel = 0.025) {
      const loops = traceText(text).map(l => ({ l, area: THREE.ShapeUtils.area(l.map(([x, y]) => ({ x, y }))) }));
      const biggest = loops.reduce((m, o) => Math.abs(o.area) > Math.abs(m) ? o.area : m, 0);
      const inside = ([x, y], l) => l.reduce((r, [ax, ay], i) => {
        const [bx, by] = l[(i + 1) % l.length];
        return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !r : r;
      }, false);
      const v2 = (l) => l.map(([x, y]) => new THREE.Vector2(x * size, y * size));
      const outer = loops.filter(o => o.area * biggest > 0).map(o => ({ l: o.l, shape: new THREE.Shape(v2(o.l)) }));
      loops.filter(o => o.area * biggest < 0).forEach(o => {
        const home = outer.find(q => inside(o.l[0], q.l));
        if (home) home.shape.holes.push(new THREE.Path(v2(o.l)));
      });
      return new THREE.ExtrudeGeometry(outer.map(o => o.shape), { depth, bevelThickness: bevel, bevelSize: bevel / 2, bevelSegments: 3 });
    }
    // sculptures standing on the ledges: [text, ledge, wall, position along it, size, colour]
    for (const [text, k, wall, along, size, color] of [
      ["अ", 1, "back", 9.6, 3.2, NEEL], ["R", 2, "back", -4.6, 2.8, HALDI], ["ज्ञ", 4, "back", 4.2, 2.5, CREAM], ["क", 4, "back", -1.6, 2.4, HALDI],
      ["ळ", 0, "back", -9.6, 3, HALDI], ["श", 2, "left", 4.6, 3, NEEL], ["B", 3, "right", 3.4, 2.7, NEEL], ["र", 0, "right", 6.5, 3.2, HALDI], ["a", 5, "back", 3, 1.9, NEEL]
    ]) {
      const g = letter(text, size, size * 0.13, 0.05);
      g.computeBoundingBox();
      g.translate(0, -g.boundingBox.min.y, -size * 0.065);
      const m = new THREE.Mesh(g, glazed({ color }));
      const out = rim(k) + 0.05;
      m.position.set(wall === "back" ? along : wall === "left" ? -out : out, ledge(k), wall === "back" ? -out : -along);
      m.rotation.y = wall === "back" ? along * -0.03 : wall === "left" ? 0.9 : -0.9;
      m.castShadow = m.receiveShadow = true;
      world.add(m);
      await breathe();
    }

    await breathe();
    // ---- water: a mirrored copy of the well under a tinted, rippling surface
    const mirror = world.clone();
    mirror.scale.y = -1;
    mirror.position.y = 2 * WATER;
    mirror.traverse(o => { o.castShadow = o.receiveShadow = false; });
    scene.add(mirror);
    const ripple = paint(256, 256, (x, w, h) => {
      const img = x.createImageData(w, h), T = Math.PI * 2 / w;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const dx = Math.cos((3 * i + 2 * j) * T) + Math.cos((-2 * i + 5 * j) * T + 1) + 0.7 * Math.cos((7 * i - 4 * j) * T + 2);
        const dy = Math.cos((2 * i + 4 * j) * T + 3) + Math.cos((5 * i - 3 * j) * T) + 0.7 * Math.cos((4 * i + 7 * j) * T + 4);
        img.data.set([128 + dx * 34, 128 + dy * 34, 255, 255], (j * w + i) * 4);
      }
      x.putImageData(img, 0, 0);
    });
    ripple.colorSpace = THREE.NoColorSpace;
    ripple.wrapS = ripple.wrapT = THREE.RepeatWrapping;
    ripple.repeat.set(4, 4);
    await breathe();
    const water = new THREE.Mesh(new THREE.PlaneGeometry(2 * hw(TIERS) + 0.2, 40), new THREE.MeshStandardMaterial({ color: 0x24459c, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.62, normalMap: ripple, normalScale: new THREE.Vector2(0.35, 0.35) }));
    water.rotation.x = -Math.PI / 2;
    water.position.set(0, WATER, 20 - hw(TIERS));
    scene.add(water);

    await breathe();
    // ---- lamps: on the ledges, and afloat
    const bowl = lathe([[0, 0], [0.16, 0.01], [0.3, 0.14], [0.32, 0.2], [0.26, 0.17], [0, 0.08]], 20);
    const flame = lathe([[0, 0], [0.07, 0.07], [0.06, 0.18], [0.02, 0.32], [0, 0.4]], 10);
    const lamps = [];
    for (let k = 2; k < TIERS; k++) for (let i = -3; i <= 3; i++) {
      const a = i * hw(k + 1) * 0.29 + 0.6, y = ledge(k), o = hw(k + 1) + 0.25;
      lamps.push({ p: [a, y, -o] }, { p: [-o, y, a] }, { p: [o, y, a] });
    }
    const still = lamps.length, spots = [[-3.4, -3], [2.6, -4], [4.2, -0.6], [-1.2, -1.2], [-4.4, 0.6], [1.2, 0.4], [3, 2.4], [-2.6, 2.8]];
    spots.forEach(([x, z]) => lamps.push({ p: [x, WATER, z], s: [1.4, 1.4, 1.4] }));
    const clay = new THREE.Color(0xc4622d);
    const bowls = batch(bowl, shiny, lamps.map(l => ({ ...l, c: clay })), false);
    const flames = batch(flame, new THREE.MeshBasicMaterial({ toneMapped: false }), lamps.map(l => ({ ...l, c: new THREE.Color(1, 0.72, 0.22) })), false);
    flames.frustumCulled = bowls.frustumCulled = false;

    await breathe();
    // ---- marigold petals: always drifting, and thrown from the flower when a translation arrives
    const COUNT = small ? 60 : 130;
    const petalShape = new THREE.PlaneGeometry(0.2, 0.28, 2, 4);
    { const a = petalShape.attributes.position;
      for (let i = 0; i < a.count; i++) { const y = a.getY(i) / 0.14; a.setX(i, a.getX(i) * (1 - y * y * 0.75)); a.setZ(i, y * y * 0.05 + Math.abs(a.getX(i)) * 0.35); }
      petalShape.computeVertexNormals(); }
    const petals = new THREE.InstancedMesh(petalShape, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), COUNT);
    petals.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    petals.frustumCulled = false;
    const drift = Array.from({ length: COUNT }, (_, i) => {
      petals.setColorAt(i, new THREE.Color([0xf2a818, 0xf07c1c, 0xe9a414, 0xd9442a][Math.floor(rnd(0, 3.4))]));
      return { p: new THREE.Vector3(rnd(-11, 11), rnd(-10, 8), rnd(-13, 5)), v: new THREE.Vector3(), a: rnd(0, 6), s: rnd(0.7, 1.5), size: rnd(0.8, 1.3) };
    });
    scene.add(petals);

    await breathe();
    // ---- the flower: petals are the languages
    const glaze = (color) => glazed({ color, fog: false });
    const profile = [[0, 0.13], [0.55, 0.14], [0.74, 0.17], [0.83, 0.235], [0.9, 0.26], [0.96, 0.235], [0.995, 0.16], [1, 0.05], [0.98, -0.08], [0.9, -0.19], [0.7, -0.25], [0, -0.27]];
    const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)));
    const dish = new THREE.LatheGeometry(curve.getPoints(56).map(v => new THREE.Vector2(Math.max(0, v.x), v.y)).reverse(), 64);
    dish.rotateX(Math.PI / 2);
    const bead = new THREE.SphereGeometry(1, 40, 28);
    bead.scale(1, 1, 0.55);
    const rig = new THREE.Group(), flower = new THREE.Group();
    rig.add(flower);
    scene.add(rig);
    const parts = [];
    for (const [i, [code, text]] of [["en", "A"], ["hi", "ह"], ["sa", "सं"], ["mr", "म"], ["mwr", "मा"], ["hinglish", "Hi"]].entries()) {
      const centre = code === "hinglish";
      const g = new THREE.Group();
      const body = new THREE.Mesh(centre ? bead : dish, glaze(centre ? HALDI : NEEL));
      if (centre) body.scale.setScalar(0.66);
      const ink = new THREE.Mesh(letter(text, centre ? 0.95 : 1.5), glaze(centre ? NEEL : CREAM));
      ink.position.z = centre ? 0.3 : 0.12;
      g.add(body, ink);
      g.traverse(o => { o.userData.code = code; });
      flower.add(g);
      parts.push({ code, centre, g, body, ink, angle: Math.PI / 2 - i * Math.PI * 2 / 5, on: 0, delay: centre ? 0 : 0.12 + i * 0.09 });
      await breathe();
    }

    await breathe();
    // ---- camera walk: rim, half way down, water level
    const EYE = [[-2.2, 4.4, 14], [0, -1.6, 10.5], [0, WATER + 2.1, 6.5]].map(v => new THREE.Vector3(...v));
    const AIM = [[-4.6, -1.2, -12], [0, -5.4, -9], [0, WATER + 0.9, -10]].map(v => new THREE.Vector3(...v));
    if (small) { EYE[0].set(0, 4.8, 14); AIM[0].set(0, 0.5, -12); }
    const eye = new THREE.Vector3(), aim = new THREE.Vector3(), tmp = new THREE.Vector3();
    const main = document.querySelector(".stage");
    let W = 1, Ht = 1, walk = 0;
    let turn = 0, speed = 0, goal = 0, clock = 0, hover = null, busy = false;
    const look = { x: 0, y: 0, tx: 0, ty: 0 };
    const out3 = (t) => 1 + 2.1 * Math.pow(t - 1, 3) + 1.1 * Math.pow(t - 1, 2); // ends with a small overshoot
    const goalWalk = () => Math.min(1, Math.max(0, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)));

    function step(dt) {
      const calm = reduceMotion.matches;
      clock += dt;
      const ease = 1 - Math.exp(-7 * dt);
      look.x += (look.tx - look.x) * ease * 0.6;
      look.y += (look.ty - look.y) * ease * 0.6;

      // camera
      walk = calm ? 0 : walk + (goalWalk() - walk) * (1 - Math.exp(-5 * dt));
      const leg = walk < 0.5 ? 0 : 1, f = step3(Math.min(1, walk * 2 - leg));
      eye.lerpVectors(EYE[leg], EYE[leg + 1], f);
      aim.lerpVectors(AIM[leg], AIM[leg + 1], f);
      camera.position.set(eye.x + look.x * 2.4, eye.y - look.y * 1.6, eye.z);
      camera.lookAt(aim);
      camera.updateMatrixWorld();
      scene.environmentRotation.copy(camera.rotation); // keep the shine in place, so letters stay readable

      // flower: sits exactly over its reserved place in the page
      const nowBusy = desk.classList.contains("busy");
      const r = host.getBoundingClientRect(), D = 9;
      const unit = 2 * D * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Ht;
      rig.visible = r.bottom > -60 && r.top < Ht + 60;
      tmp.set((r.left + r.width / 2 - W / 2) * unit, (Ht / 2 - r.top - r.height / 2) * unit, -D);
      rig.position.copy(camera.localToWorld(tmp));
      rig.lookAt(camera.position); // face the viewer wherever it sits on screen, so glare never hides a letter
      rig.scale.setScalar(Math.min(r.height, r.width) * unit / 6.7);
      if (nowBusy && !calm) speed += (7 - speed) * ease; // spins while translating
      else speed += ((goal - turn) * 42 - speed * 9) * dt;
      turn += speed * dt;
      if (busy && !nowBusy) {
        goal += Math.round((turn - goal) / (Math.PI * 2)) * Math.PI * 2;
        if (!calm && state.result && !out.classList.contains("error")) burst();
      }
      busy = nowBusy;
      flower.rotation.x = -0.17 + look.y + Math.sin(clock * 0.7) * 0.05;
      flower.rotation.y = -0.14 + look.x + Math.sin(clock * 0.5) * 0.1;
      parts.forEach((p, i) => {
        p.on += ((p.code === state.to ? 1 : p.code === hover ? 0.35 : 0) - p.on) * ease;
        const bloom = out3(Math.min(1, Math.max(0, (clock - p.delay) / 0.9)));
        const a = p.angle + turn, d = 1.74 * bloom;
        const lift = p.on * (p.centre ? 0.55 : 0.4) + Math.sin(clock * 0.9 + i * 1.3) * 0.04;
        p.g.position.set(p.centre ? 0 : Math.cos(a) * d, p.centre ? 0 : Math.sin(a) * d, lift + (p.centre ? 0.12 : 0));
        p.g.scale.setScalar(Math.max(0.001, bloom) * (1 + p.on * (p.centre ? 0.3 : 0.08)));
        if (!p.centre) {
          p.body.material.color.lerpColors(NEEL, HALDI, p.on);
          p.ink.material.color.lerpColors(CREAM, NEEL, p.on);
        }
      });

      // falling petals
      drift.forEach((q, i) => {
        q.v.x += (Math.sin(clock * 0.6 + q.a) * 0.35 - q.v.x) * dt * 1.6;
        q.v.y += (-0.45 * q.s - q.v.y) * dt * 1.6;
        q.v.z += (Math.cos(clock * 0.5 + q.a) * 0.2 - q.v.z) * dt * 1.6;
        q.p.addScaledVector(q.v, dt);
        if (q.p.y < WATER) q.p.set(Math.sin(q.a * 91 + clock) * 11, 9, -4 + Math.cos(q.a * 57 + clock) * 9);
        dummy.position.copy(q.p);
        dummy.rotation.set(clock * q.s + q.a, q.a * 3 + clock * 0.4, clock * 0.7 * q.s);
        dummy.scale.setScalar(q.size);
        dummy.updateMatrix();
        petals.setMatrixAt(i, dummy.matrix);
      });
      petals.instanceMatrix.needsUpdate = true;

      // water and lamps
      ripple.offset.set(clock * 0.012, clock * 0.02);
      dummy.rotation.set(0, 0, 0);
      lamps.forEach((l, i) => {
        const afloat = i >= still, s = afloat ? 1.4 : 1;
        const x = l.p[0] + (afloat ? Math.sin(clock * 0.2 + i) * 0.3 : 0), y = l.p[1] + (afloat ? Math.sin(clock * 1.1 + i * 2) * 0.03 : 0);
        dummy.position.set(x, y, l.p[2]);
        dummy.scale.setScalar(s);
        if (afloat) { dummy.updateMatrix(); bowls.setMatrixAt(i, dummy.matrix); }
        dummy.position.y += 0.1 * s;
        dummy.scale.set(s, s * (1 + Math.sin(clock * 9 + i * 5) * 0.09 + Math.sin(clock * 5.3 + i) * 0.08), s);
        dummy.updateMatrix();
        flames.setMatrixAt(i, dummy.matrix);
      });
      bowls.instanceMatrix.needsUpdate = flames.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
    }
    function burst() {
      // when the flower is scrolled away, throw from just above the view instead
      const from = rig.visible ? rig.position.clone() : camera.localToWorld(new THREE.Vector3(0, 4.2, -9));
      drift.slice(0, Math.round(COUNT * 0.6)).forEach((q, i) => {
        q.p.copy(from);
        const a = i * 2.4, k = 2 + (i % 7) * 0.7;
        q.v.set(Math.cos(a) * k, Math.sin(a) * k * 0.7 + 2.4, 1.5 + (i % 5) * 0.5);
      });
    }

    // the translator lies back like a tablet and stands up as it scrolls into place
    function tilt() {
      const t = (main.getBoundingClientRect().top / innerHeight - 0.32) / 0.6;
      const deg = reduceMotion.matches || desk.contains(document.activeElement) ? 0 : 26 * step3(Math.min(1, Math.max(0, t)));
      desk.style.transform = deg > 0.1 ? "rotateX(" + deg.toFixed(2) + "deg)" : "";
    }

    const settle = () => { goalNow(); turn = goal; speed = 0; clock = 4; look.x = look.y = look.tx = look.ty = 0; parts.forEach(p => { p.on = p.code === state.to ? 1 : 0; }); step(0); };
    function goalNow() {
      const p = parts.find(q => q.code === state.to);
      if (!p || p.centre) return;
      const full = Math.PI * 2, want = Math.PI / 2 - p.angle;
      goal = want + Math.round((goal - want) / full) * full; // shortest way round
    }
    heroSync = () => { goalNow(); if (reduceMotion.matches) settle(); };

    // smoothness guard: if frames come slowly, draw fewer pixels; stop if that does not help
    let slow = 0, seen = 0, last = 0, before = 0, guard = true, over = false, late = 0;
    const pixels = (d) => { dpr = d; renderer.setPixelRatio(d); renderer.setSize(W, Ht, false); };
    function loop(now) {
      const gap = last ? now - last : 16;
      last = now;
      if (gap < 1500) { slow += gap; seen++; }
      if (seen === 45 || slow > 2500) {
        const ms = slow / seen;
        // under ~9 frames a second (no graphics chip) the 3D would only make typing slow: use the flat drawing
        late = ms > 110 ? late + 1 : 0;
        if (late > 1) return giveUp();
        if (guard && before && ms > before * 0.93) { guard = false; pixels(dpr / 0.8); }
        else if (guard && ms > 21 && dpr > 0.75) { before = ms; pixels(dpr * 0.8); }
        else before = 0;
        slow = seen = 0;
      }
      tilt();
      step(Math.min(0.033, gap / 1000));
    }
    function layout() {
      if (over) return;
      W = canvas.clientWidth; Ht = canvas.clientHeight;
      if (!W || !Ht) return;
      renderer.setSize(W, Ht, false);
      camera.aspect = W / Ht;
      camera.fov = camera.aspect < 0.8 ? 58 : 46;
      camera.updateProjectionMatrix();
      if (reduceMotion.matches) settle();
    }
    function update() {
      if (over) return;
      last = 0;
      renderer.setAnimationLoop(reduceMotion.matches ? null : loop);
      if (reduceMotion.matches) { tilt(); settle(); }
    }

    // pointer: look around, and click a petal to choose its language
    const ray = new THREE.Raycaster(), at = new THREE.Vector2();
    const hit = (e) => {
      if (!rig.visible || (e.target.closest && e.target.closest(".stage, header, footer"))) return null;
      at.set(e.clientX / W * 2 - 1, 1 - e.clientY / Ht * 2);
      ray.setFromCamera(at, camera);
      const h = ray.intersectObject(flower, true)[0];
      return h ? h.object.userData.code : null;
    };
    addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || reduceMotion.matches) return;
      look.tx = (e.clientX / innerWidth - 0.5) * 0.5;
      look.ty = (e.clientY / innerHeight - 0.5) * 0.35;
      const h = hit(e);
      if (h !== hover) { hover = h; document.documentElement.style.cursor = h ? "pointer" : ""; }
    }, { passive: true });
    addEventListener("click", (e) => {
      const code = hit(e);
      const b = code && [...toGroup.children].find(c => c.dataset.code === code);
      if (b) b.click();
    });
    addEventListener("scroll", () => { if (reduceMotion.matches && !over) settle(); }, { passive: true });
    reduceMotion.addEventListener("change", update);
    function giveUp() {
      over = true;
      renderer.setAnimationLoop(null);
      heroSync = () => {};
      rig.visible = false; // nothing left to click
      document.documentElement.style.cursor = "";
      desk.style.transform = "";
      canvas.remove();
      host.classList.add("flat");
    }
    canvas.addEventListener("webglcontextlost", giveUp, { once: true });

    goalNow();
    turn = goal - 1.6;
    walk = goalWalk();
    layout();
    renderer.shadowMap.needsUpdate = true;
    addEventListener("resize", layout); // before the wait below: the phone may be turned meanwhile
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    update();
    canvas.classList.add("on");
  }

  /* ---------------- links on the page that act on the translator ---------------- */
  const toDesk = () => {
    src.focus({ preventScroll: true });
    desk.style.transform = ""; // stand it up first, so the scroll stops at its real top edge
    desk.scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" });
  };
  document.querySelectorAll('a[href="#desk"]').forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    if (a.dataset.to && state.to !== a.dataset.to) pick("to", a.dataset.to);
    toDesk();
  }));
  // already on this page: go up without a reload, so typed text is not lost
  document.querySelector(".brand").addEventListener("click", e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
  });

  buildChips();
  renderChips();
  renderHistory();
  updateCount();
  // decoration last, when the browser is idle, so the translator is never slowed down
  (window.requestIdleCallback || ((f) => setTimeout(f, 600)))(startHero3D);
})();
