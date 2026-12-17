/**
 * Bima Ma'nah (بما معناه) v2.0 — Thematic + Safe Morphological + Zero-Hallucination Quran Engine
 *
 * Guarantees:
 * 1. ZERO AI-generated Quranic text: every displayed verse is resolved strictly by (surah, ayah)
 *    against the local verified 6,236-ayah Tanzil Uthmani canonical dataset.
 * 2. Open Itqan Community Thematic Backbone:
 *    - Integrates "العنوان لموضوعات القرآن" (ashamsITQAN/unwan — 1,107 thematic sections) as a
 *      first-class 3rd BM25 search field + thematic passage viewer + live version.json auto-updater.
 *    - Uses schema-validated external data/colloquial_bridge.json aligned with
 *      adelpro/quran-search-engine's subjects.json format.
 * 3. Safe Arabic Morphology & Retrieval Discipline:
 *    - 2-pass vocabulary-aware stemming (ZERO blind single-letter ب/ف/ك/ل root corruption -> eliminates
 *      false homonyms like بيعوضه ↔ بعوضة).
 *    - Dual/plural normalization (الأنثيين ↔ الأنثى) & proper-name protection (يونس/يوسف/موسى).
 *    - Tuned 3-field BM25 (b = 0.25) so long Ahkam ayat (4:11, 4:12, 4:176, 2:282, 5:6) are never crushed.
 *    - Query-concept coverage scoring + homograph disambiguation + opposite-polarity guard.
 *    - Strict top-tier pinning for NON_AYAH_GUARD ("⚠️ ليست آية!") verified authentic alternatives.
 */

(function (global) {
  'use strict';

  const STOP_WORDS = new Set([
    // Arabic function words & prepositions
    'في', 'من', 'علي', 'إلى', 'الي', 'عن', 'ان', 'أن', 'إن', 'انه', 'إنه', 'انها', 'إنها', 'انك',
    'ما', 'لا', 'لم', 'لن', 'هل', 'قد', 'كل', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي', 'الذين',
    'اللي', 'يلي', 'بين', 'بعد', 'قبل', 'مع', 'هو', 'هي', 'هم', 'نحن', 'انا', 'انت', 'انتم',
    'يكون', 'كان', 'كانت', 'كانوا', 'ليس', 'ليست', 'له', 'لها', 'لهم', 'لكم', 'به', 'بها', 'بهم',
    'عليه', 'عليها', 'عليهم', 'فيها', 'فيه', 'فيهم', 'منه', 'منها', 'منهم', 'اليه', 'اليها', 'اليهم',
    'حتى', 'حتي', 'لما', 'لو', 'اذا', 'إذا', 'عندما', 'حين', 'لانه', 'لأن', 'عشان', 'علشان',
    'بس', 'مش', 'مو', 'مافي', 'لحد', 'الا', 'إلا', 'او', 'أو', 'ثم', 'بل', 'ايضا', 'كذلك',
    // Query meta-words (prevent hijacking like قصة -> موسى, كيفية -> كيف 17:21!)
    'ايه', 'آية', 'ايات', 'آيات', 'سوره', 'سورة', 'قران', 'قرآن', 'القران', 'القرآن', 'القرانيه', 'القرآنية',
    'بما', 'معناه', 'معناها', 'معني', 'معنى', 'بمعني', 'يعني', 'تقريبا', 'زي', 'مثل', 'كده', 'كذا',
    'بتقول', 'تقول', 'يقول', 'قال', 'بتتكلم', 'تتكلم', 'يتكلم', 'تتحدث', 'يتحدث', 'توضح', 'يوضح',
    'تبين', 'يبين', 'تدل', 'يدل', 'تشير', 'يشير', 'تذكر', 'يذكر', 'تخص', 'يخص', 'تتناول', 'يتناول',
    'قصه', 'قصة', 'قصص', 'موضوع', 'بخصوص', 'حول', 'كيفيه', 'كيفية', 'كيف', 'تحصل', 'يحصل',
    'احكام', 'أحكام', 'حكم', 'فضيله', 'فضل', 'المقصود', 'ربنا', 'الله', 'سبحانه', 'وتعالى', 'تعالي', 'تعالى',
    'شيء', 'شئ', 'حاجه', 'حاجة', 'واحد', 'احد', 'حد', 'ناس', 'الناس', 'شخص', 'انسان', 'الانسان',
    'الاخرين', 'اخرين', 'الاخر', 'غيره', 'غيرك', 'غيرهم', 'الغير', 'حولك', 'معهم', 'والتي', 'والذي',
    // English stopwords & query meta-words
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'in', 'to', 'for', 'on', 'with', 'that',
    'this', 'about', 'there', 'verse', 'verses', 'ayah', 'ayat', 'surah', 'quran', 'allah', 'god',
    'says', 'said', 'something', 'like', 'meaning', 'where', 'when', 'who', 'what', 'which', 'how',
    'not', 'does', 'do', 'will', 'can', 'be', 'it', 'you', 'your', 'his', 'her', 'their', 'from',
    'and', 'or', 'but', 'into', 'gets', 'get', 'makes', 'make', 'story', 'regarding', 'explaining', 'whoever'
  ]);

  // Proper names & protected nouns that must NEVER undergo imperfect-verb prefix stripping
  const PROPER_OR_PROTECTED = new Set([
    'يونس', 'يوسف', 'يعقوب', 'يحيي', 'يس', 'نوح', 'لوط', 'داود', 'سليمان', 'موسي', 'عيسي',
    'هارون', 'ابراهيم', 'اسماعيل', 'اسحاق', 'ادم', 'فرعون', 'قارون', 'مريم', 'لقمان', 'شعيب',
    'صالح', 'هود', 'ايوب', 'زكريا', 'اليسع', 'الياس', 'ادريس', 'طالوت', 'جالوت', 'قريش',
    'يتيم', 'يتامي', 'يمين', 'يوم', 'ينابيع', 'بعوضه', 'بعوض', 'بطن', 'بحر', 'بلد', 'بشر', 'بقر',
    'تقوي', 'توبه', 'تراب', 'تاجر', 'تجاره', 'نار', 'نور', 'نفس', 'نعمه', 'نهر', 'نجم', 'نساء',
    'نكاح', 'نبي', 'نبا', 'نصيب', 'نصف', 'نصر', 'نعم', 'تيمم', 'تفسير', 'تلاوه'
  ]);

  // Known irregular/weak Arabic roots where surface form doesn't trivially match via prefix/suffix strip
  const IRREGULAR_LEMMAS = new Map([
    ['يرث', 'ورث'], ['ترث', 'ورث'], ['ترثونه', 'ورث'], ['يرثونه', 'ورث'], ['ارث', 'ورث'],
    ['ميراث', 'ورث'], ['مواريث', 'ورث'], ['فميراثه', 'ورث'], ['ورثه', 'ورث'], ['وارث', 'ورث'],
    ['الانثيين', 'انثي'], ['انثيين', 'انثي'], ['الاناث', 'انثي'], ['اناثا', 'انثي'], ['اناث', 'انثي'], ['انثي', 'انثي'],
    ['ذكورا', 'ذكر'], ['ذكور', 'ذكر'], ['للذكر', 'ذكر'],
    ['اليتامي', 'يتيم'], ['يتامي', 'يتيم'], ['يتيما', 'يتيم'], ['اليتيم', 'يتيم'],
    ['الفقراء', 'فقير'], ['فقراء', 'فقير'], ['للفقراء', 'فقير'],
    ['المساكين', 'مسكين'], ['مساكين', 'مسكين'], ['والمساكين', 'مسكين'], ['مسكينا', 'مسكين'],
    ['الاولاد', 'ولد'], ['اولادكم', 'ولد'], ['اولاد', 'ولد'], ['ولدا', 'ولد'], ['والد', 'ولد'], ['الوالدين', 'والد'], ['بالوالدين', 'والد'],
    ['الازواج', 'زوج'], ['ازواجكم', 'زوج'], ['ازواجا', 'زوج'], ['زوجين', 'زوج'],
    ['السفهاء', 'سفيه'], ['سفهاء', 'سفيه'],
    ['الاموال', 'مال'], ['اموالكم', 'مال'], ['اموالهم', 'مال'], ['اموال', 'مال'], ['باموال', 'مال'],
    ['الصابرون', 'صبر'], ['الصابرين', 'صبر'], ['صابرين', 'صبر'], ['صابرا', 'صبر'], ['اصبروا', 'صبر'],
    ['يصبر', 'صبر'], ['يصبروا', 'صبر'], ['تصبروا', 'صبر'], ['صبروا', 'صبر'], ['اصبر', 'صبر'], ['بالصبر', 'صبر'],
    ['تؤتوا', 'اتي'], ['اتوا', 'اتي'], ['اعطوا', 'عطي'], ['تعطوا', 'عطي'],
    ['يغفر', 'غفر'], ['استغفروا', 'غفر'], ['مغفره', 'غفر'], ['غفارا', 'غفر'],
    ['تغيير', 'غير'], ['يغير', 'غير'], ['يغيروا', 'غير'], ['بيغير', 'غير'], ['يتغيروا', 'غير'],
    ['الصلاه', 'صلاه'], ['صلاه', 'صلاه'], ['يصلي', 'صلاه'], ['للصلاه', 'صلاه'],
    ['الزكاه', 'زكاه'], ['زكاه', 'زكاه'], ['الصدقات', 'صدقه'], ['صدقات', 'صدقه'], ['تصدقوا', 'صدقه'],
    ['الصيام', 'صوم'], ['صيام', 'صوم'], ['صوم', 'صوم'], ['فليصمه', 'صوم'], ['تصوموا', 'صوم'],
    ['الطلاق', 'طلق'], ['طلقتم', 'طلق'], ['المطلقات', 'طلق'], ['طلاق', 'طلق'],
    ['العده', 'عده'], ['عده', 'عده'], ['عدتهن', 'عده'],
    ['الوضوء', 'وضوء'], ['تيمم', 'تيمم'], ['التيمم', 'تيمم'], ['فتيمموا', 'تيمم'],
    ['الشهود', 'شهد'], ['شهداء', 'شهد'], ['واستشهدوا', 'شهد'], ['اشهاد', 'شهد'], ['الاشهاد', 'شهد'],
    ['تداينتم', 'دين'], ['بدين', 'دين'], ['مديون', 'دين'],
    ['الكتابه', 'كتب'], ['كتابه', 'كتب'], ['فاكتبوه', 'كتب'], ['كاتب', 'كتب'], ['يكتب', 'كتب'],
    ['المتطهرين', 'طهر'], ['يطهروا', 'طهر'], ['الطهاره', 'طهر'], ['تطهر', 'طهر'],
    ['التقمه', 'لقم'], ['فالتقمه', 'لقم'], ['ابتلعه', 'بلع'],
    ['الظلمات', 'ظلمت'], ['ظلمات', 'ظلمت'],
    ['الاصنام', 'صنم'], ['اصنام', 'صنم'],
    ['السفينه', 'سفن'], ['الفلك', 'فلك'],
    ['فتيه', 'فتي'], ['الفتيه', 'فتي'],
    ['الكلاله', 'كلاله'], ['كلاله', 'كلاله'],
    ['القصاص', 'قصص_حكم'], ['قصاص', 'قصص_حكم'],
    ['القتلي', 'قتل'], ['القتل', 'قتل'], ['قتل', 'قتل'],
    ['الغيبه', 'غيب'], ['غيبه', 'غيب'], ['يغتب', 'غيب'],
    ['ميتا', 'موت'], ['الميت', 'موت'], ['ميت', 'موت'], ['الموت', 'موت'], ['يموت', 'موت'], ['مات', 'موت'],
    ['شكرتم', 'شكر'], ['اشكروا', 'شكر'], ['يشكر', 'شكر'], ['الشاكرين', 'شكر'],
    ['لازيدنكم', 'زيد'], ['بيزيدكم', 'زيد'], ['يزيدكم', 'زيد'], ['يزيد', 'زيد'], ['زياده', 'زيد'],
    ['النعم', 'نعمه'], ['نعمه', 'نعمه'], ['بنعمه', 'نعمه'],
    ['تقنطوا', 'قنط'], ['قنوط', 'قنط'], ['تياسوا', 'ياس'], ['تياس', 'ياس'], ['ياس', 'ياس'],
    ['الذنوب', 'ذنب'], ['ذنوبكم', 'ذنب'], ['ذنوب', 'ذنب'], ['ذنب', 'ذنب'],
    ['الرحمه', 'رحم'], ['رحمه', 'رحم'], ['رحيم', 'رحم'], ['الرحمن', 'رحم'],
    ['يرزقه', 'رزق'], ['يرزق', 'رزق'], ['بيرزق', 'رزق'], ['الرزق', 'رزق'], ['فارزقوهم', 'رزق'],
    ['يتق', 'تقي'], ['يتقيه', 'تقي'], ['يتقي', 'تقي'], ['التقوي', 'تقي'], ['المتقين', 'تقي'],
    ['مخرجا', 'خرج'], ['مخرج', 'خرج'],
    ['يحتسب', 'حسب'], ['يتوقع', 'توقع'], ['يتوقعه', 'توقع'],
    ['تنهرهما', 'نهر'], ['احسانا', 'حسن'], ['المحسنين', 'حسن'], ['احسن', 'حسن'],
    ['ينفقون', 'نفق'], ['انفاق', 'نفق'], ['المنفقين', 'نفق'],
    ['سنابل', 'سنبل'], ['حبه', 'حبب'], ['يضاعف', 'ضعف'], ['مضاعفه', 'ضعف'], ['تضاعف', 'ضعف'], ['ضعف', 'ضعف'],
    ['تعاونوا', 'عون'], ['مساعده', 'سعد'], ['يساعد', 'سعد'], ['ساعد', 'سعد'],
    ['يطعمون', 'طعم'], ['اطعام', 'طعم'], ['الطعام', 'طعم'],
    ['يؤثرون', 'اثر'], ['ايثار', 'اثر'],
    ['اكراه', 'كره'], ['تكرهوا', 'كره'], ['تكره', 'كره'], ['فكرهتموه', 'كره'],
    ['يكلف', 'كلف'], ['وسعها', 'وسع'], ['طاقتها', 'طاقه'], ['طاقه', 'طاقه'],
    ['العسر', 'عسر'], ['عسر', 'عسر'], ['يسرا', 'يسر'], ['يسر', 'يسر'],
    ['سيهدين', 'هدي'], ['هدي', 'هدي'], ['الهدايه', 'هدي'],
    ['حزني', 'حزن'], ['وحزني', 'حزن'], ['تحزن', 'حزن'], ['حزن', 'حزن'], ['حزين', 'حزن'],
    ['بثي', 'بثث'],
    ['تطمئن', 'طمان'], ['طمانينه', 'طمان'], ['القلوب', 'قلب'], ['قلوبهم', 'قلب'],
    ['السكينه', 'سكن'], ['لتسكنوا', 'سكن'],
    ['ابصارهم', 'بصر'], ['ابصارهن', 'بصر'], ['الابصار', 'بصر'], ['يغضوا', 'غض'], ['يغضضن', 'غض'], ['وغض', 'غض']
  ]);

  // 1. Arabic Normalization (strips all harakat, Quranic marks, unifies alef/taa/yaa)
  function normalizeAr(str) {
    if (!str) return '';
    return String(str)
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/[ىئ]/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/[^\u0621-\u064Aa-zA-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  // Extract initial hamza signature for soft disambiguation (e.g. إيمان vs أيمان)
  function hamzaSignature(rawWord) {
    if (!rawWord) return '';
    const cleaned = String(rawWord).replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
    if (/^(ال|وال|بال|فال|كال|لل)?إ/.test(cleaned)) return 'hamza_below';
    if (/^(ال|وال|بال|فال|كال|لل)?أ/.test(cleaned)) return 'hamza_above';
    return '';
  }

  /**
   * Safe Arabic stemmer (v2.0):
   * - NEVER blindly strips single-letter ب/ف/ك/ل from arbitrary words (fixes بعوضة ↔ بيعوضه!)
   * - Handles definite articles (وال/فال/بال/كال/لل/ال), dual/plural/pronoun suffixes (including يين -> ي),
   *   irregular Quranic lemmas, and safe imperfect verb prefixes (protected against proper names).
   * - Colloquial prefixes (بيـ/بتـ/بنـ/حيـ/هيـ) are ONLY stripped when isQuery=true!
   */
  function safeStem(word, isQuery = false, vocabSet = null) {
    if (!word) return '';
    if (/^[a-z0-9]+$/.test(word)) return word;
    if (IRREGULAR_LEMMAS.has(word)) return IRREGULAR_LEMMAS.get(word);
    if (PROPER_OR_PROTECTED.has(word)) return word;
    if (word.length === 3 && (word[0] === 'و' || word[0] === 'ف') && vocabSet && !vocabSet.has(word) && vocabSet.has(word.slice(1))) {
      return word.slice(1);
    }
    if (word.length <= 3) return word;

    let w = word;

    // Step 1: Query-only colloquial verb prefixes (never applied to Quranic text!)
    if (isQuery) {
      const colloqPrefs = ['بي', 'بت', 'بن', 'حي', 'هي'];
      for (const cp of colloqPrefs) {
        if (w.startsWith(cp) && w.length - cp.length >= 3 && !PROPER_OR_PROTECTED.has(w)) {
          // e.g. بيعوضه -> يعوضه -> عوض, بيغير -> يغير -> غير, بيحمل -> يحمل -> حمل
          const cand = (cp === 'بي' || cp === 'حي' || cp === 'هي') ? ('ي' + w.slice(2)) : (cp === 'بت' ? ('ت' + w.slice(2)) : ('ن' + w.slice(2)));
          w = cand;
          if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
          break;
        }
      }
    }

    // Step 2: Unambiguous definite-article & compound prefixes (safe on both index & query)
    const defPrefs = ['وبال', 'فبال', 'ولل', 'فلل', 'وال', 'فال', 'بال', 'كال', 'لل', 'ال'];
    for (const p of defPrefs) {
      if (w.startsWith(p) && w.length - p.length >= 3) {
        const rest = w.slice(p.length);
        // Protect words like الله/الذي/اليم
        if (p === 'ال' && (w === 'اليم' || w === 'اله' || w === 'الهه')) break;
        w = rest;
        if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
        if (PROPER_OR_PROTECTED.has(w)) return w;
        break;
      }
    }

    // Step 3: Vocabulary-verified conjunction/preposition و / ف / ب ONLY when remainder is a known base word
    // (Strictly guarded by PROPER_OR_PROTECTED and baseVocab so roots like بعوضة / بحر / فقراء are NEVER corrupted!)
    if (w.length >= 4 && (w[0] === 'و' || w[0] === 'ف' || w[0] === 'ب') && !PROPER_OR_PROTECTED.has(w)) {
      const rest = w.slice(1);
      if (rest.length >= 3) {
        if (IRREGULAR_LEMMAS.has(rest)) return IRREGULAR_LEMMAS.get(rest);
        if (vocabSet && vocabSet.has(rest)) {
          w = rest;
        }
      }
    }

    // Step 4: Safe suffixes (including dual -يين / -تين / -ين / -ان and pronouns)
    const sufs = ['هما', 'تين', 'يين', 'تان', 'يان', 'كم', 'هم', 'هن', 'ون', 'ين', 'ان', 'ات', 'ها', 'نا', 'وا', 'تم', 'تن', 'ني', 'يه', 'ه'];
    for (const s of sufs) {
      if (w.endsWith(s) && w.length - s.length >= 3) {
        if (s === 'يين') {
          // e.g. انثيين -> انثي
          w = w.slice(0, -2);
        } else if (s === 'تين') {
          w = w.slice(0, -3);
        } else {
          w = w.slice(0, -s.length);
        }
        if (w.endsWith('يي') && w.length >= 4) w = w.slice(0, -1);
        if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
        if (PROPER_OR_PROTECTED.has(w)) return w;
        break;
      }
    }

    // Step 5: Safe 4-letter imperfect verb prefix (ي/ت/ن + 3-letter root, e.g. يصبر -> صبر, يعوض -> عوض, يحمل -> حمل)
    if (w.length === 4 && (w[0] === 'ي' || w[0] === 'ت' || w[0] === 'ن') && !PROPER_OR_PROTECTED.has(w)) {
      const root3 = w.slice(1);
      if (!PROPER_OR_PROTECTED.has(root3)) {
        w = root3;
      }
    }

    if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
    return w;
  }

  function tokenize(str, keepStop = false) {
    const norm = normalizeAr(str);
    if (!norm) return [];
    return norm.split(' ').filter(t => t.length >= 2 && (keepStop || !STOP_WORDS.has(t)));
  }

  // Schema validator aligned with adelpro/quran-search-engine's validateSubjectData
  function validateBridgeData(data) {
    const errors = [];
    if (!data || typeof data !== 'object') {
      return { valid: false, errors: ['bridgeData must be an object'] };
    }
    if (!Array.isArray(data.subjects)) {
      errors.push('subjects must be an array');
    } else {
      data.subjects.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') {
          errors.push(`subjects[${idx}] must be an object`);
          return;
        }
        if (typeof entry.subject !== 'string' || !entry.subject.trim()) {
          errors.push(`subjects[${idx}].subject must be a non-empty string`);
        }
        if (!Array.isArray(entry.english)) {
          errors.push(`subjects[${idx}].english must be an array`);
        }
        if (!Array.isArray(entry.arabic) || entry.arabic.length === 0) {
          errors.push(`subjects[${idx}].arabic must be a non-empty array`);
        }
      });
    }
    if (data.phrase_rewrites && !Array.isArray(data.phrase_rewrites)) {
      errors.push('phrase_rewrites must be an array');
    }
    return { valid: errors.length === 0, errors };
  }

  // 2. Famous Non-Ayah / Common Misquote Guardrail ("⚠️ تنبيه: هذه ليست آية!")
  // Related authentic verses are STRICTLY PINNED to top slots when matched.
  const NON_AYAH_GUARD = [
    {
      patterns: ['اعمل لدنياك', 'كانك تعيش ابدا', 'لاخرتك كانك تموت غدا', 'work for this world as if'],
      title: 'تنبيه: هذه العبارة ليست آية قرآنية (ولا حديثا ثابتا)',
      detail: 'عبارة «اعمل لدنياك كأنك تعيش أبدا، واعمل لآخرتك كأنك تموت غدا» من الأقوال المأثورة المشهورة، وليست آية في القرآن ولا حديثا صحيحا مرفوعا للنبي ﷺ. وأقرب الآيات القرآنية في التوازن بين الدنيا والآخرة:',
      related: [[28, 77], [2, 201]]
    },
    {
      patterns: ['اطلبوا العلم ولو في الصين', 'اطلب العلم ولو بالصين', 'seek knowledge even in china'],
      title: 'تنبيه: هذه العبارة ليست آية قرآنية (وحديثها ضعيف/موضوع)',
      detail: '«اطلبوا العلم ولو بالصين» ليست آية، بل رواية اشتهر تضعيفها والحكم بوضعها عند أهل الحديث. وإليك الآيات الصحيحة في فضل العلم:',
      related: [[20, 114], [58, 11], [39, 9]]
    },
    {
      patterns: ['النظافه من الايمان', 'نظافه من الايمان', 'cleanliness is part of faith', 'cleanliness is half'],
      title: 'تنبيه: «النظافة من الإيمان» ليست آية قرآنية',
      detail: 'هي عبارة مشهورة وليست آية ولا نصا حرفيا لحديث صحيح (والثابت في صحيح مسلم: «الطهور شطر الإيمان»). وإليك الآيات القرآنية في حب الله للتطهر:',
      related: [[2, 222], [9, 108]]
    },
    {
      patterns: ['انما الاعمال بالنيات', 'الاعمال بالنيات', 'actions are judged by intentions', 'deeds are by intentions'],
      title: 'تنبيه: هذا حديث نبوي شريف وليس آية قرآنية',
      detail: '«إنما الأعمال بالنيات، وإنما لكل امرئ ما نوى» هو أول حديث في صحيح البخاري (متفق عليه)، وليس آية قرآنية. وأقرب الآيات في الإخلاص وقبول النية:',
      related: [[98, 5], [22, 37], [39, 2]]
    },
    {
      patterns: ['الاقربون اولي بالمعروف', 'الاقربون اولى بالمعروف', 'charity begins at home'],
      title: 'تنبيه: «الأقربون أولى بالمعروف» ليست آية حرفية',
      detail: 'هي قاعدة فقهية وعبارة مشهورة مستنبطة من المعاني الشرعية، وليست نص آية قرآنية. وإليك الآيات الصحيحة في الأولوية في الإنفاق والإحسان للأقربين:',
      related: [[2, 215], [4, 36], [17, 26]]
    },
    {
      patterns: ['من جد وجد', 'ومن زرع حصد', 'من سار علي الدرب وصل'],
      title: 'تنبيه: هذا مثل عربي وليس آية قرآنية',
      detail: '«من جد وجد ومن زرع حصد» حكمة ومثل عربي مشهور وليس آية. وأقرب آية قرآنية في ثمرة السعي:',
      related: [[53, 39], [53, 40], [17, 19]]
    },
    {
      patterns: ['حب الوطن من الايمان', 'love of homeland'],
      title: 'تنبيه: «حب الوطن من الإيمان» ليست آية ولا حديثا صحيحا',
      detail: 'عبارة متداولة وليست آية في القرآن ولا حديثا ثابتا عن النبي ﷺ.',
      related: [[4, 66], [28, 85]]
    },
    {
      patterns: ['الدين المعامله', 'الدين المعاملة'],
      title: 'تنبيه: «الدين المعاملة» ليست آية ولا نص حديث حرفي',
      detail: 'عبارة شائعة صحيحة في معناها العام لكنها ليست آية قرآنية ولا نصا حرفيا لحديث. ومن أجمع الآيات في حسن التعامل والأخلاق:',
      related: [[16, 90], [4, 36], [41, 34]]
    },
    {
      patterns: ['السماء لا تمطر ذهبا', 'لا تمطر ذهبا ولا فضه'],
      title: 'تنبيه: هذا أثر مشهور عن عمر بن الخطاب رضي الله عنه وليس آية',
      detail: 'المقولة منسوبة لأثر عمر بن الخطاب رضي الله عنه في الحث على السعي، وليست آية قرآنية. وإليك الآيات في السعي والرزق:',
      related: [[67, 15], [62, 10], [53, 39]]
    },
    {
      patterns: ['تفاءلوا بالخير تجدوه', 'تفائلوا بالخير تجدوه'],
      title: 'تنبيه: «تفاءلوا بالخير تجدوه» ليست آية ولا حديثا ثابتا بهذا اللفظ',
      detail: 'العبارة ليست آية قرآنية (والثابت في الحديث الصحيح أنه ﷺ كان يعجبه الفأل الحسن). وإليك آيات حسن الظن والأمل والفرج:',
      related: [[94, 5], [94, 6], [12, 87]]
    },
    {
      patterns: ['اتق شر من احسنت اليه', 'اتق شر من احسنت'],
      title: 'تنبيه: هذا مثل عربي وليس آية ولا حديثا',
      detail: '«اتق شر من أحسنت إليه» مقولة شائعة وليست من القرآن ولا السنة، بل القرآن يأمر بدفع السيئة بالحسنة:',
      related: [[41, 34], [23, 96]]
    },
    {
      patterns: ['ان الله لا يضيع اجر من احسن عملا', 'الله لا يضيع اجر من احسن عملا'],
      title: 'تنبيه دقيق في اللفظ القرآني (خلط شائع بين آيتين!)',
      detail: 'كثير من الناس يخلط بين آيتين فيقول «إن الله لا يضيع أجر من أحسن عملا»، واللفظ القرآني الدقيق هو: «إِنَّا لَا نُضِيعُ أَجْرَ مَنْ أَحْسَنَ عَمَلًا» [الكهف: 30]، وفي موضع آخر: «فَإِنَّ اللَّهَ لَا يُضِيعُ أَجْرَ الْمُحْسِنِينَ» [هود: 115]:',
      related: [[18, 30], [11, 115], [9, 120]]
    },
    {
      patterns: ['ولا تزر وازره وزر اخري', 'لا تزر وازرة وزر اخرى'],
      title: 'تحقق من اللفظ الدقيق',
      detail: 'نعم هذه آية قرآنية صحيحة تكررت في خمسة مواضع في القرآن الكريم (بلفظ «وَلَا تَزِرُ وَازِرَةٌ وِزْرَ أُخْرَىٰ»):',
      related: [[6, 164], [17, 15], [35, 18], [39, 7], [53, 38]]
    }
  ];

  // Minimal fallback bridge in case external JSON wasn't loaded
  const FALLBACK_BRIDGE = { phrase_rewrites: [], subjects: [] };

  // 3. Engine Class (v2.0)
  class BimaManahEngine {
    constructor(canonicalData, options = {}) {
      this.data = canonicalData;
      this.surahMap = new Map();
      this.ayahKeyMap = new Map(); // "s:a" -> idx
      this.ayat = canonicalData.ayat; // [s, a, globalNum, uthmani, clean, muyassar]
      this.unwanMeta = null;
      this.ayahTopicMap = new Array(this.ayat.length).fill(null); // idx -> { id, surah, from, to, title, status, parentTitle, parentFrom, parentTo }

      // Three distinct inverted indexes (exact surface + safe stem)
      this.invQuranExact = new Map();
      this.invQuranStem = new Map();
      this.invTafsirExact = new Map();
      this.invTafsirStem = new Map();
      this.invTopicExact = new Map();
      this.invTopicStem = new Map();

      // Vocabulary set for safe 2-pass prefix verification
      this.baseVocab = new Set();

      this.docLenQ = new Uint16Array(this.ayat.length);
      this.docLenT = new Uint16Array(this.ayat.length);
      this.docLenP = new Uint16Array(this.ayat.length);
      this.avgLenQ = 1;
      this.avgLenT = 1;
      this.avgLenP = 1;

      // Normalized ayah & tafsir caches for fast phrase & polarity checks
      this.cleanNormCache = new Array(this.ayat.length);
      this.tafsirNormCache = new Array(this.ayat.length);

      // Schema-validated colloquial/English bridge
      this.bridge = FALLBACK_BRIDGE;
      this.bridgeValidation = { valid: true, errors: [] };
      if (options.bridgeData) {
        this.loadBridgeData(options.bridgeData);
      }

      this._buildCoreIndex();
      if (options.unwanData) {
        this.loadUnwanData(options.unwanData);
      }
    }

    loadBridgeData(bridgeData) {
      const check = validateBridgeData(bridgeData);
      this.bridgeValidation = check;
      if (check.valid) {
        this.bridge = bridgeData;
      } else {
        console.warn('Invalid colloquial_bridge.json:', check.errors);
      }
      return check;
    }

    _addPosting(inv, term, idx) {
      if (!term || term.length < 2) return;
      let m = inv.get(term);
      if (!m) { m = new Map(); inv.set(term, m); }
      m.set(idx, (m.get(idx) || 0) + 1);
    }

    _buildCoreIndex() {
      for (const s of this.data.surahs) {
        this.surahMap.set(s[0], { num: s[0], ar: s[1], en: s[2], count: s[3] });
      }

      // Pass 1: build base vocabulary (without stripping single-letter و/ف)
      const qTokLists = new Array(this.ayat.length);
      const tTokLists = new Array(this.ayat.length);

      for (let i = 0; i < this.ayat.length; i++) {
        const row = this.ayat[i];
        this.ayahKeyMap.set(`${row[0]}:${row[1]}`, i);
        const cNorm = normalizeAr(row[4]);
        const tNorm = normalizeAr(row[5]);
        this.cleanNormCache[i] = cNorm;
        this.tafsirNormCache[i] = tNorm;

        const qToks = cNorm ? cNorm.split(' ').filter(t => t.length >= 2 && !STOP_WORDS.has(t)) : [];
        const tToks = tNorm ? tNorm.split(' ').filter(t => t.length >= 2 && !STOP_WORDS.has(t)) : [];
        qTokLists[i] = qToks;
        tTokLists[i] = tToks;

        for (const t of qToks) {
          this.baseVocab.add(t);
          if (t.startsWith('ال') && t.length >= 5) this.baseVocab.add(t.slice(2));
        }
        for (const t of tToks) {
          this.baseVocab.add(t);
          if (t.startsWith('ال') && t.length >= 5) this.baseVocab.add(t.slice(2));
        }
      }

      // Pass 2: build exact + safe-stem inverted indexes for Quran & Tafsir (with stem memoization for fast boot)
      const stemMemo = new Map();
      const fastStem = (tok) => {
        let res = stemMemo.get(tok);
        if (res === undefined) {
          res = safeStem(tok, false, this.baseVocab);
          stemMemo.set(tok, res);
        }
        return res;
      };
      this._stemMemo = stemMemo;

      let sumQ = 0, sumT = 0;
      for (let i = 0; i < this.ayat.length; i++) {
        const qToks = qTokLists[i];
        this.docLenQ[i] = qToks.length || 1;
        sumQ += this.docLenQ[i];
        for (const t of qToks) {
          this._addPosting(this.invQuranExact, t, i);
          const st = fastStem(t);
          this._addPosting(this.invQuranStem, st, i);
          if (t.startsWith('ال') && t.length >= 5) {
            this._addPosting(this.invQuranExact, t.slice(2), i);
          }
        }

        const tToks = tTokLists[i];
        this.docLenT[i] = tToks.length || 1;
        sumT += this.docLenT[i];
        for (const t of tToks) {
          this._addPosting(this.invTafsirExact, t, i);
          const st = fastStem(t);
          this._addPosting(this.invTafsirStem, st, i);
          if (t.startsWith('ال') && t.length >= 5) {
            this._addPosting(this.invTafsirExact, t.slice(2), i);
          }
        }
      }

      this.avgLenQ = sumQ / Math.max(1, this.ayat.length);
      this.avgLenT = sumT / Math.max(1, this.ayat.length);
    }

    /**
     * Loads & indexes "العنوان لموضوعات القرآن" (ashamsITQAN/unwan)
     * Can be called at boot with bundled offline copy AND hot-reloaded after live version.json update!
     */
    loadUnwanData(unwanData) {
      if (!unwanData || !Array.isArray(unwanData.topics)) return false;

      this.unwanMeta = {
        name: unwanData.name || 'العنوان لموضوعات القرآن',
        version: unwanData.version || 'unknown',
        date: unwanData.date || '',
        counts: unwanData.counts || { topics: unwanData.topics.length, finest: unwanData.topics.length }
      };

      this.ayahTopicMap.fill(null);
      this.invTopicExact.clear();
      this.invTopicStem.clear();
      this.docLenP.fill(0);

      let sumP = 0;
      let coveredCount = 0;

      for (const topic of unwanData.topics) {
        const s = Number(topic.surah);
        const parentTitle = topic.title || '';
        const parentFrom = Number(topic.from);
        const parentTo = Number(topic.to);
        const parentStatus = topic.status || 'proposed';

        const segments = (Array.isArray(topic.parts) && topic.parts.length)
          ? topic.parts.map(p => ({
              id: p.id || `${s}:${p.from}-${p.to}`,
              surah: s,
              from: Number(p.from),
              to: Number(p.to),
              title: p.title || parentTitle,
              status: p.status || parentStatus,
              parentTitle,
              parentFrom,
              parentTo
            }))
          : [{
              id: topic.id || `${s}:${parentFrom}-${parentTo}`,
              surah: s,
              from: parentFrom,
              to: parentTo,
              title: parentTitle,
              status: parentStatus,
              parentTitle: '',
              parentFrom,
              parentTo
            }];

        for (const seg of segments) {
          // Combine fine part title + parent title (deduplicated) for maximum recall
          const combinedTitle = (seg.parentTitle && seg.parentTitle !== seg.title)
            ? `${seg.title} ${seg.parentTitle}`
            : seg.title;
          const pToks = tokenize(combinedTitle, false);
          for (const t of pToks) this.baseVocab.add(t);

          for (let a = seg.from; a <= seg.to; a++) {
            const idx = this.ayahKeyMap.get(`${s}:${a}`);
            if (idx === undefined) continue;
            this.ayahTopicMap[idx] = seg;
            this.docLenP[idx] = pToks.length || 1;
            sumP += this.docLenP[idx];
            coveredCount++;

            for (const t of pToks) {
              this._addPosting(this.invTopicExact, t, idx);
              const st = safeStem(t, false, this.baseVocab);
              this._addPosting(this.invTopicStem, st, idx);
              if (t.startsWith('ال') && t.length >= 5) {
                this._addPosting(this.invTopicExact, t.slice(2), idx);
              }
            }
          }
        }
      }

      this.avgLenP = coveredCount > 0 ? (sumP / coveredCount) : 6;
      return true;
    }

    /**
     * Live Auto-Updater for ashamsITQAN/unwan honoring LICENSE.md:
     * Reads remote version.json, compares version, fetches fresh unwan.json only on change.
     */
    static async checkUnwanUpdate({
      currentVersion = '',
      repoBase = 'https://raw.githubusercontent.com/ashamsITQAN/unwan/main',
      storagePrefix = 'bima_manah_unwan_',
      minIntervalMs = 12 * 60 * 60 * 1000
    } = {}) {
      try {
        const lastCheck = Number(localStorage.getItem(storagePrefix + 'last_check') || 0);
        if (Date.now() - lastCheck < minIntervalMs) {
          const cached = localStorage.getItem(storagePrefix + 'data');
          if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed && parsed.version && parsed.version !== currentVersion) {
              return { updated: true, source: 'cache', data: parsed };
            }
          }
          return { updated: false, reason: 'throttled' };
        }

        localStorage.setItem(storagePrefix + 'last_check', String(Date.now()));
        const vRes = await fetch(`${repoBase}/version.json`, { cache: 'no-store' });
        if (!vRes.ok) return { updated: false, reason: `HTTP ${vRes.status}` };
        const remoteVer = await vRes.json();

        const cachedVer = localStorage.getItem(storagePrefix + 'version') || currentVersion;
        if (!remoteVer.version || remoteVer.version === cachedVer) {
          return { updated: false, version: cachedVer };
        }

        const dRes = await fetch(`${repoBase}/data/unwan.json`, { cache: 'no-store' });
        if (!dRes.ok) return { updated: false, reason: `HTTP ${dRes.status}` };
        const freshData = await dRes.json();
        if (!Array.isArray(freshData.topics) || freshData.topics.length < 900) {
          return { updated: false, reason: 'invalid_schema' };
        }

        try {
          localStorage.setItem(storagePrefix + 'version', freshData.version);
          localStorage.setItem(storagePrefix + 'data', JSON.stringify(freshData));
        } catch {}

        return { updated: true, source: 'remote', data: freshData };
      } catch (err) {
        return { updated: false, reason: err.message };
      }
    }

    /**
     * Strict Canonical Lookup — the ONLY source of displayed Quranic text.
     */
    resolveCanonical(surahNum, ayahNum) {
      const idx = this.ayahKeyMap.get(`${Number(surahNum)}:${Number(ayahNum)}`);
      if (idx === undefined) return null;
      const r = this.ayat[idx];
      const sm = this.surahMap.get(r[0]);
      const prev = idx > 0 && this.ayat[idx - 1][0] === r[0] ? { ayah: this.ayat[idx - 1][1], uthmani: this.ayat[idx - 1][3] } : null;
      const next = idx + 1 < this.ayat.length && this.ayat[idx + 1][0] === r[0] ? { ayah: this.ayat[idx + 1][1], uthmani: this.ayat[idx + 1][3] } : null;
      const topic = this.ayahTopicMap[idx] || null;
      return {
        surah: r[0],
        ayah: r[1],
        globalNum: r[2],
        surahNameAr: sm.ar,
        surahNameShort: sm.ar.replace(/^سُورَةُ\s+/, ''),
        surahNameEn: sm.en,
        uthmani: r[3],
        clean: r[4],
        muyassar: r[5],
        prev,
        next,
        topic
      };
    }

    /**
     * Returns all canonical ayat in the same Al-Unwan thematic passage as (surah, ayah).
     */
    getTopicPassage(surahNum, ayahNum) {
      const idx = this.ayahKeyMap.get(`${Number(surahNum)}:${Number(ayahNum)}`);
      if (idx === undefined) return null;
      const topic = this.ayahTopicMap[idx];
      if (!topic) return null;
      const verses = [];
      for (let a = topic.from; a <= topic.to; a++) {
        const i = this.ayahKeyMap.get(`${topic.surah}:${a}`);
        if (i !== undefined) {
          const r = this.ayat[i];
          verses.push({ surah: r[0], ayah: r[1], uthmani: r[3], muyassar: r[5] });
        }
      }
      return { ...topic, verses };
    }

    checkNonAyahGuard(query) {
      const qNorm = normalizeAr(query);
      if (!qNorm) return null;
      for (const g of NON_AYAH_GUARD) {
        for (const pat of g.patterns) {
          const pNorm = normalizeAr(pat);
          if (qNorm.includes(pNorm) || (pNorm.length > 10 && qNorm.length > 10 && this._tokenOverlap(qNorm, pNorm) >= 0.72)) {
            return g;
          }
        }
      }
      return null;
    }

    _tokenOverlap(a, b) {
      const sa = new Set(a.split(' ').filter(x => x.length >= 2));
      const sb = new Set(b.split(' ').filter(x => x.length >= 2));
      if (!sb.size) return 0;
      let hit = 0;
      for (const w of sb) if (sa.has(w)) hit++;
      return hit / sb.size;
    }

    /**
     * Detect homograph & polarity intent signals from query tokens
     */
    _analyzeQueryContext(qNorm, rawTokens, stems) {
      const hasAny = (list) => list.some(t => rawTokens.includes(t) || stems.includes(t) || qNorm.includes(t));

      const isInheritanceOrGender =
        (hasAny(['ذكر', 'للذكر', 'ذكور']) && hasAny(['انثي', 'الانثي', 'اناث', 'ميراث', 'مواريث', 'ورث', 'ضعف', 'حظ', 'نصيب', 'زوجين'])) ||
        hasAny(['ميراث', 'مواريث', 'فرائض', 'ورث', 'كلاله']);

      const isDebtContext =
        hasAny(['دين', 'بدين', 'تداينتم', 'مديون', 'قرض', 'ربا']) &&
        hasAny(['كتابه', 'كتب', 'فاكتبوه', 'اجل', 'مسمي', 'شهود', 'شهد', 'قرض', 'ربا', 'بيع', 'رهن']);

      const isBackbitingContext =
        hasAny(['غيبه', 'غيب', 'يغتب', 'تجسس', 'لحم', 'ميت', 'موت']);

      const isPositivePatienceReward =
        hasAny(['صبر', 'يصبر', 'صابر', 'الصابرين', 'الصابرون']) &&
        hasAny(['بيعوضه', 'يعوضه', 'يعوض', 'عوض', 'اجر', 'جزاء', 'ثواب', 'خير', 'فرج', 'رحمه', 'ربنا', 'الله']);

      const isWuduContext =
        hasAny(['وضوء', 'الوضوء', 'تيمم', 'التيمم', 'غسل', 'الغسل', 'طهاره', 'الطهاره']);

      return {
        isInheritanceOrGender,
        isDebtContext,
        isBackbitingContext,
        isPositivePatienceReward,
        isWuduContext
      };
    }

    /**
     * Local Hybrid Search v2.0:
     *  - Layer 1: Safe Arabic morphology + phrase rewrites + schema-validated colloquial/English bridge
     *  - Layer 2: 3-Field BM25 (Quran Text + Tafsir Muyassar + Al-Unwan 1,107 Thematic Sections, b=0.25)
     *  - Layer 3: Query-Concept Coverage + Exact Substring Bonus + Polarity/Homograph Disambiguation
     *  - Layer 4: Strict Top-Tier Guardrail Pinning ("⚠️ هذه ليست آية!")
     */
    searchLocal(query, extraKeywords = [], maxResults = 20) {
      const t0 = performance.now();
      const qNorm = normalizeAr(query);
      const rawTokens = tokenize(query, false);
      const stems = rawTokens.map(t => safeStem(t, true, this.baseVocab));
      const guard = this.checkNonAyahGuard(query);
      const ctx = this._analyzeQueryContext(qNorm, rawTokens, stems);

      // Extract explicit hamza hints from original query (e.g. إيمان vs أيمان)
      const hamzaHints = new Map();
      for (const origTok of String(query || '').split(/\s+/)) {
        const sig = hamzaSignature(origTok);
        if (sig) {
          const n = normalizeAr(origTok);
          if (n && !STOP_WORDS.has(n)) hamzaHints.set(n, sig);
        }
      }

      // 1. Phrase Rewrites (high-precision colloquial/English -> canonical Quran/Tafsir concepts)
      // Tokenizes multi-word expansions properly AND captures multi-word Quranic phrases for verbatim matching!
      const phraseExpanded = new Set();
      const rewrittenPhrases = [];
      const matchedSubjects = [];
      for (const pr of (this.bridge.phrase_rewrites || [])) {
        const mNorm = normalizeAr(pr.match);
        if (mNorm && qNorm.includes(mNorm)) {
          for (const exp of pr.expand) {
            const en = normalizeAr(exp);
            if (!en) continue;
            if (en.includes(' ')) {
              rewrittenPhrases.push(en);
              for (const subTok of tokenize(en, false)) phraseExpanded.add(subTok);
            } else if (!STOP_WORDS.has(en)) {
              phraseExpanded.add(en);
            }
          }
        }
      }

      // 2. Schema-validated Subject Bridge (expands ONLY when >= 2 hits OR strong unambiguous single trigger!)
      const subjectExpanded = new Map(); // term -> subject title_ar for honest per-result attribution
      const AMBIGUOUS_SINGLE_TRIGGERS = new Set([
        'ذكر', 'الذكر', 'اموال', 'مال', 'دين', 'الدين', 'صلاه', 'الصلاه', 'اجل', 'اخوه', 'اخيه',
        'خير', 'شر', 'عمل', 'حق', 'عين', 'فقراء', 'مساكين', 'نفس', 'قوم', 'حال', 'صبر', 'كبر',
        'موت', 'حياه', 'رحمه', 'علم', 'نار', 'ماء', 'طعام', 'تقوي', 'قلب', 'يد', 'رجل', 'امر',
        'male', 'female', 'share', 'good', 'work', 'life', 'peace', 'help', 'time', 'force', 'fire', 'water', 'poor', 'needy'
      ]);

      for (const subj of (this.bridge.subjects || [])) {
        // Homograph gates: prevent wrong subject expansion
        if (subj.subject === 'religious_freedom' && ctx.isDebtContext) continue;
        if (subj.subject === 'prayer_dua' && ctx.isWuduContext) continue;

        const allTriggers = [
          ...(subj.english || []),
          ...(subj.colloquial || []),
          ...(subj.arabic || [])
        ];
        const hitSet = new Set();
        let hasStrongSingle = false;

        for (const trig of allTriggers) {
          const tn = normalizeAr(trig);
          if (!tn) continue;
          const ts = safeStem(tn, true, this.baseVocab);
          const isEng = /^[a-z0-9 ]+$/.test(tn);

          let matched = false;
          if (tn.includes(' ')) {
            matched = qNorm.includes(tn);
            if (matched) hasStrongSingle = true;
          } else if (isEng) {
            matched = rawTokens.includes(tn) || (tn.length >= 5 && rawTokens.some(rt => rt.startsWith(tn)));
          } else {
            matched = rawTokens.includes(tn) || stems.includes(ts);
          }

          if (matched) {
            hitSet.add(ts || tn);
            if (!AMBIGUOUS_SINGLE_TRIGGERS.has(tn) && !AMBIGUOUS_SINGLE_TRIGGERS.has(ts) && tn.length >= 4) {
              // English & colloquial domain-specific triggers count as strong single triggers
              if (isEng || (subj.colloquial && subj.colloquial.includes(trig)) || subj.subject.startsWith('prophet_')) {
                hasStrongSingle = true;
              }
            }
          }
        }

        if (hitSet.size >= 2 || (hitSet.size === 1 && hasStrongSingle)) {
          matchedSubjects.push({
            subject: subj.subject,
            label: subj.title_ar || subj.subject,
            hits: hitSet.size,
            quranTerms: (subj.arabic || []).slice(0, 6)
          });
          // Expand into canonical Arabic terms (split any multi-word entries cleanly) with label provenance
          for (const arTerm of (subj.arabic || [])) {
            for (const an of tokenize(arTerm, false)) {
              if (!subjectExpanded.has(an)) subjectExpanded.set(an, subj.title_ar || subj.subject);
            }
          }
        }
      }

      // Add extra AI-suggested Quranic keywords if provided
      for (const kw of extraKeywords) {
        for (const tok of tokenize(kw, false)) {
          phraseExpanded.add(tok);
        }
      }

      // 3. Build concept slots for Query-Concept Coverage scoring
      // Each distinct direct query token gets a concept ID (0..K-1) so matching multiple DISTINCT query concepts is rewarded.
      const conceptMap = new Map(); // normalized/stemmed term -> Set(conceptId)
      const totalDirectConcepts = new Set();
      rawTokens.forEach((rt, ci) => {
        // Ignore pure English tokens in Arabic concept count if Arabic expansions replaced them
        const isEng = /^[a-z0-9]+$/.test(rt);
        if (isEng) return;
        const st = stems[ci];
        totalDirectConcepts.add(ci);
        if (!conceptMap.has(rt)) conceptMap.set(rt, new Set());
        conceptMap.get(rt).add(ci);
        if (st && st !== rt) {
          if (!conceptMap.has(st)) conceptMap.set(st, new Set());
          conceptMap.get(st).add(ci);
        }
      });

      // 4. Three-Field BM25 Scoring (b = 0.25 fixes long Ahkam verse bias!)
      const scores = new Map(); // idx -> score
      const matchedConceptsByDoc = new Map(); // idx -> Set(conceptId)
      const topicHitByDoc = new Map(); // idx -> topicScore
      const subjectLabelByDoc = new Map(); // idx -> Map(label -> score)
      const N = this.ayat.length;
      const k1 = 1.2;

      const recordConcept = (idx, term) => {
        const cids = conceptMap.get(term);
        if (!cids) return;
        let s = matchedConceptsByDoc.get(idx);
        if (!s) { s = new Set(); matchedConceptsByDoc.set(idx, s); }
        for (const c of cids) s.add(c);
      };

      const scoreField = (term, weight, inv, docLens, avgLen, bParam, trackTopic = false, subjectLabel = null) => {
        const postings = inv.get(term);
        if (!postings) return;
        const df = postings.size;
        if (df > N * 0.40) return;
        const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
        for (const [idx, tf] of postings.entries()) {
          const dl = docLens[idx] || 1;
          const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - bParam + bParam * (dl / avgLen))));
          const add = bm25 * weight;
          scores.set(idx, (scores.get(idx) || 0) + add);
          recordConcept(idx, term);
          if (trackTopic) {
            topicHitByDoc.set(idx, (topicHitByDoc.get(idx) || 0) + add);
          }
          if (subjectLabel) {
            let sm = subjectLabelByDoc.get(idx);
            if (!sm) { sm = new Map(); subjectLabelByDoc.set(idx, sm); }
            sm.set(subjectLabel, (sm.get(subjectLabel) || 0) + add);
          }
        }
      };

      // A) Direct user Arabic tokens (highest precision: Exact > Stem, across Quran + Tafsir + Al-Unwan Topic)
      const directExactDone = new Set();
      const directStemDone = new Set();
      rawTokens.forEach((rt, idxTok) => {
        if (/^[a-z0-9]+$/.test(rt)) return;
        const st = stems[idxTok];

        // Context-aware de-weighting for homographs
        let termMult = 1.0;
        if (ctx.isInheritanceOrGender && (rt === 'ذكر' || st === 'ذكر')) {
          // Only match للذكر/ذكر in gender/inheritance contexts; rely heavily on exact للذكر
          termMult = rt === 'للذكر' ? 1.35 : 0.7;
        }
        if (ctx.isBackbitingContext && (rt === 'اخوه' || st === 'اخو')) {
          termMult = 0.55; // let غيبة/لحم/ميت dominate over أخوة
        }

        if (!directExactDone.has(rt)) {
          directExactDone.add(rt);
          scoreField(rt, 2.75 * termMult, this.invQuranExact, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(rt, 1.55 * termMult, this.invTafsirExact, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(rt, 2.15 * termMult, this.invTopicExact, this.docLenP, this.avgLenP, 0.20, true);
        }
        if (st && !directStemDone.has(st)) {
          directStemDone.add(st);
          scoreField(st, 1.65 * termMult, this.invQuranStem, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(st, 0.95 * termMult, this.invTafsirStem, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(st, 1.35 * termMult, this.invTopicStem, this.docLenP, this.avgLenP, 0.20, true);
        }
      });

      // B) High-precision Phrase Rewrite terms (e.g. بيعوضه, للذكر ضعف, بطن الحوت, English phrases)
      const phraseDone = new Set();
      for (const term of phraseExpanded) {
        if (phraseDone.has(term)) continue;
        phraseDone.add(term);
        const st = safeStem(term, false, this.baseVocab);
        scoreField(term, 2.25, this.invQuranExact, this.docLenQ, this.avgLenQ, 0.25, false);
        scoreField(term, 1.35, this.invTafsirExact, this.docLenT, this.avgLenT, 0.25, false);
        scoreField(term, 1.75, this.invTopicExact, this.docLenP, this.avgLenP, 0.20, true);
        if (st && st !== term) {
          scoreField(st, 1.20, this.invQuranStem, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(st, 0.75, this.invTafsirStem, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(st, 1.00, this.invTopicStem, this.docLenP, this.avgLenP, 0.20, true);
        }
      }

      // C) Subject-Bridge Expanded Terms (modest weight — reinforces thematic recall without hijacking!)
      const subjDone = new Set();
      for (const [term, subjLabel] of subjectExpanded.entries()) {
        if (directExactDone.has(term) || phraseDone.has(term) || subjDone.has(term)) continue;
        subjDone.add(term);
        const st = safeStem(term, false, this.baseVocab);
        const enBoost = totalDirectConcepts.size === 0 ? 1.85 : 0.85;
        scoreField(term, 1.15 * enBoost, this.invQuranExact, this.docLenQ, this.avgLenQ, 0.25, false, subjLabel);
        scoreField(term, 0.75 * enBoost, this.invTafsirExact, this.docLenT, this.avgLenT, 0.25, false, subjLabel);
        scoreField(term, 1.05 * enBoost, this.invTopicExact, this.docLenP, this.avgLenP, 0.20, true, subjLabel);
        if (st && st !== term && !directStemDone.has(st)) {
          scoreField(st, 0.65 * enBoost, this.invQuranStem, this.docLenQ, this.avgLenQ, 0.25, false, subjLabel);
          scoreField(st, 0.45 * enBoost, this.invTafsirStem, this.docLenT, this.avgLenT, 0.25, false, subjLabel);
        }
      }

      // 5. Post-scoring refinements: Concept Coverage + Verbatim Phrase Bonus + Hamza + Polarity Guard
      const arDirectTokens = rawTokens.filter(t => !/^[a-z0-9]+$/.test(t));
      const verbatim2Grams = [];
      for (let i = 0; i + 1 < arDirectTokens.length; i++) {
        verbatim2Grams.push(`${arDirectTokens[i]} ${arDirectTokens[i + 1]}`);
      }
      const verbatimFull = arDirectTokens.length >= 2 ? arDirectTokens.slice(0, 5).join(' ') : '';

      for (const [idx, baseScore] of scores.entries()) {
        let sc = baseScore;
        const cNorm = this.cleanNormCache[idx];
        const tNorm = this.tafsirNormCache[idx];
        const topic = this.ayahTopicMap[idx];
        const topicNorm = topic ? normalizeAr(`${topic.title} ${topic.parentTitle || ''}`) : '';

        // 5a) Query-concept coverage multiplier (rewards verses matching multiple distinct query terms)
        if (totalDirectConcepts.size >= 2) {
          const hitCount = matchedConceptsByDoc.get(idx)?.size || 0;
          const covRatio = hitCount / totalDirectConcepts.size;
          sc *= (0.58 + 0.72 * covRatio);
        }

        // 5b) Exact contiguous phrase / bigram bonus in Quran clean text & Tafsir
        if (verbatimFull.length >= 6 && cNorm.includes(verbatimFull)) {
          sc += 34;
        } else if (verbatim2Grams.length) {
          let bgHits = 0;
          for (const bg of verbatim2Grams) {
            if (cNorm.includes(bg)) bgHits += 2;
            else if (tNorm.includes(bg) || topicNorm.includes(bg)) bgHits += 1;
          }
          if (bgHits > 0) sc += Math.min(24, bgHits * 6.5);
        }
        if (rewrittenPhrases.length) {
          for (const rp of rewrittenPhrases) {
            const wordCnt = rp.split(' ').length;
            const bonus = wordCnt >= 3 ? 32 : 18;
            if (cNorm.includes(rp)) sc += bonus;
            else if (tNorm.includes(rp) || topicNorm.includes(rp)) sc += Math.round(bonus * 0.5);
          }
        }

        // 5c) Soft hamza disambiguation (e.g. إيمان vs أيمان)
        if (hamzaHints.size > 0) {
          const rawQ = this.ayat[idx][4];
          for (const [normW, wantSig] of hamzaHints.entries()) {
            if (cNorm.includes(normW)) {
              const hasMatchingHamza = rawQ.split(/\s+/).some(rw => normalizeAr(rw) === normW && hamzaSignature(rw) === wantSig);
              if (hasMatchingHamza) sc += 5;
              else sc *= 0.85;
            }
          }
        }

        // 5d) Context-specific homograph & polarity guards
        if (ctx.isInheritanceOrGender) {
          const isDhikrQuran = /بذكر الله|نزلنا الذكر|القران|تطمئن القلوب/.test(cNorm);
          if (isDhikrQuran) sc *= 0.12;
          const hasExplicitInheritance =
            stems.includes('ورث') || /ميراث|مواريث|ورث|ترث|يرث|فرائض|كلاله|تقسيم/.test(qNorm);
          const isInheritanceVerse =
            topicNorm.includes('المواريث') || topicNorm.includes('الكلاله') ||
            /حظ الانثيين|ميراث|ترث|مما ترك|فلهن ثلثا|فلها النصف|يورث كلاله/.test(`${cNorm} ${tNorm}`);
          if (isInheritanceVerse) {
            sc *= 1.50;
          } else if (hasExplicitInheritance) {
            // Downrank non-inheritance verses (e.g. 53:21, 42:49, 6:143, 30:54) when query asks about inheritance
            sc *= 0.22;
          }
        }

        if (ctx.isPositivePatienceReward) {
          // Exclude punitive verses where patience is mocking/about Hellfire (e.g. 41:24 فإن يصبروا فالنار مثوى لهم)
          const isPunitiveContext =
            /فالنار مثوي|النار ماواهم|يصبروا علي العذاب|حشر اعداء الله|جزاء اعداء الله|سواء علينا اجزعنا ام صبرنا/.test(`${cNorm} ${tNorm} ${topicNorm}`);
          if (isPunitiveContext) {
            sc *= 0.15;
          }
          // Reward genuine patience-reward verses
          if (/الصابرون اجرهم|لنجزين الذين صبروا|بشر الصابرين|جزاء الصابرين|لا يضيع اجر المحسنين/.test(`${cNorm} ${tNorm} ${topicNorm}`)) {
            sc *= 1.40;
          }
        }

        if (ctx.isDebtContext) {
          if (topicNorm.includes('الدين') && (topicNorm.includes('الكتابه') || topicNorm.includes('الرهن') || cNorm.includes('تداينتم'))) {
            sc *= 1.40;
          }
          if (cNorm.includes('لا اكراه في الدين') || cNorm.includes('ذائقه الموت')) {
            sc *= 0.25;
          }
        }

        if (ctx.isWuduContext) {
          if (topicNorm.includes('الوضوء') || topicNorm.includes('الطهاره') || topicNorm.includes('التيمم')) {
            sc *= 1.35;
          }
        }

        scores.set(idx, sc);
      }

      // 6. Strict Top-Tier Pinning for NON_AYAH_GUARD ("⚠️ ليست آية!")
      const pinnedIdxs = [];
      const pinnedSet = new Set();
      if (guard && Array.isArray(guard.related)) {
        for (const [s, a] of guard.related) {
          const idx = this.ayahKeyMap.get(`${s}:${a}`);
          if (idx !== undefined && !pinnedSet.has(idx)) {
            pinnedSet.add(idx);
            pinnedIdxs.push(idx);
          }
        }
      }

      // Sort secondary results with gentle per-section diversity in the top 6 so one short passage
      // (e.g. 68:48-50) doesn't crowd out another key surah/passage (e.g. 21:87) in top results.
      const rawSecondary = [...scores.entries()]
        .filter(([idx]) => !pinnedSet.has(idx) && scores.get(idx) > 0.5)
        .sort((a, b) => b[1] - a[1]);

      const secondaryRanked = [];
      const deferred = [];
      const passageCounts = new Map();
      for (const item of rawSecondary) {
        const [idx] = item;
        const t = this.ayahTopicMap[idx];
        const pKey = t ? `${t.surah}:${t.from}-${t.to}` : `single:${idx}`;
        const cnt = passageCounts.get(pKey) || 0;
        // Allow up to 2 verses from the same Al-Unwan passage in the initial top-6 slots
        // (unless the passage is an Ahkam passage where multiple verses are central, e.g. 4:11+4:12 -> cap 2 still lets both in!)
        if (secondaryRanked.length < 6 && cnt >= 2 && rawSecondary.length > 8) {
          deferred.push(item);
        } else {
          passageCounts.set(pKey, cnt + 1);
          secondaryRanked.push(item);
        }
      }
      for (const item of deferred) secondaryRanked.push(item);

      const maxSecondaryScore = secondaryRanked.length ? secondaryRanked[0][1] : 12;

      const formatItem = ({ idx, score, pinnedByGuard, topRefScore }) => {
        const r = this.ayat[idx];
        const can = this.resolveCanonical(r[0], r[1]);
        const relPct = pinnedByGuard
          ? Math.max(94, 99 - pinnedIdxs.indexOf(idx) * 2)
          : Math.min(99, Math.max(35, Math.round((score / Math.max(topRefScore, 12)) * 96)));

        // Honest per-result attribution: ONLY cite a subject if THIS verse actually scored on it
        let topSubjLabel = '';
        const sm = subjectLabelByDoc.get(idx);
        if (sm && sm.size) {
          let bestVal = 0;
          for (const [lbl, val] of sm.entries()) {
            if (val > bestVal) { bestVal = val; topSubjLabel = lbl; }
          }
          if (bestVal < 3.0) topSubjLabel = '';
        }

        let reason = '';
        if (pinnedByGuard) {
          reason = '📌 مثبّتة بواسطة الدرع — أقرب آية قرآنية صحيحة تؤدي نفس المعنى المقصود';
        } else if (can.topic && (topicHitByDoc.get(idx) || 0) > 2.5) {
          const statusNote = can.topic.status === 'proposed' ? ' (عنوان موضوعي مقترح)' : '';
          reason = `ربط موضوعي عبر مشروع العنوان: «${can.topic.title}»${statusNote} + النص العثماني والتفسير الميسر`;
        } else if (topSubjLabel) {
          reason = `ربط دلالي وموضوعي (${topSubjLabel}) مع النص العثماني والتفسير الميسر`;
        } else {
          reason = 'تطابق معنوي ولفظي مع النص العثماني والتفسير الميسر';
        }

        return {
          ...can,
          score,
          pinnedByGuard,
          confidence: (pinnedByGuard || relPct >= 78) ? 'high' : (relPct >= 52 ? 'medium' : 'related'),
          matchPct: relPct,
          reason,
          sourceTag: pinnedByGuard ? 'guard_pinned' : 'lexicon'
        };
      };

      // 7. Adaptive Precision Cutoff (eliminates low-relevance tail noise like 18–25% single-word collisions!)
      //    - If NON_AYAH_GUARD matched: primary results = STRICTLY the pinned authentic verses ONLY.
      //    - Otherwise: keep primary results above the 36% relative score floor AND before any steep >=2.55x cliff drop.
      //    - Remaining broader hits are placed cleanly in `broaderResults` (hidden by default unless user clicks to expand).
      const primaryRaw = [];
      const broaderRaw = [];

      if (pinnedIdxs.length > 0) {
        pinnedIdxs.forEach((idx, p_i) => {
          primaryRaw.push({ idx, score: Math.max(maxSecondaryScore * 1.35, 60) - p_i * 2, pinnedByGuard: true });
        });
        for (const [idx, sc] of secondaryRanked) {
          if (broaderRaw.length >= 10) break;
          broaderRaw.push({ idx, score: sc, pinnedByGuard: false });
        }
      } else if (secondaryRanked.length > 0) {
        const topRawScore = secondaryRanked[0][1];
        const minPrimaryScore = Math.max(12, topRawScore * 0.36);
        let cliffHit = false;
        let prevScore = topRawScore;

        for (let k = 0; k < secondaryRanked.length && (primaryRaw.length + broaderRaw.length) < maxResults; k++) {
          const [idx, sc] = secondaryRanked[k];
          if (k === 0) {
            primaryRaw.push({ idx, score: sc, pinnedByGuard: false });
            prevScore = sc;
            continue;
          }
          const dropRatio = prevScore / Math.max(sc, 0.01);
          if (!cliffHit && sc >= minPrimaryScore && !(dropRatio >= 2.55 && sc < topRawScore * 0.50) && primaryRaw.length < 8) {
            primaryRaw.push({ idx, score: sc, pinnedByGuard: false });
            prevScore = sc;
          } else {
            cliffHit = true;
            if (sc >= topRawScore * 0.18 && broaderRaw.length < 10) {
              broaderRaw.push({ idx, score: sc, pinnedByGuard: false });
            }
          }
        }
      }

      const topRefScore = primaryRaw.length ? primaryRaw[0].score : 1;
      const results = primaryRaw.map(item => formatItem({ ...item, topRefScore }));
      const broaderResults = broaderRaw.map(item => formatItem({ ...item, topRefScore }));

      const ms = Math.round(performance.now() - t0);
      return {
        guard,
        matchedClusters: matchedSubjects
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 4)
          .map(x => ({ label: x.label, quranTerms: x.quranTerms.slice(0, 5) })),
        unwanActive: Boolean(this.unwanMeta),
        unwanVersion: this.unwanMeta?.version || null,
        results,
        broaderResults,
        totalCandidates: primaryRaw.length + broaderRaw.length,
        elapsedMs: ms
      };
    }

    /**
     * Gemini Free API Semantic / Audio Coordinate Locator
     * STRICT RULE: Gemini NEVER supplies displayed Quranic text — ONLY (surah, ayah) IDs!
     * Grounded with top local Al-Unwan thematic candidates (inspired by tool-augmented search d/194).
     */
    async queryGeminiLocator({ apiKey, textQuery, audioBase64, audioMime, model = 'gemini-3.5-flash-lite', localHints = [] }) {
      const hintBlock = localHints.length
        ? `\nTop local thematic/BM25 candidates from the verified Quran + Al-Unwan index (use as helpful grounding, or pick better authentic coordinates if needed):\n` +
          localHints.slice(0, 5).map(h => `- ${h.surah}:${h.ayah} (${h.surahNameShort})${h.topic ? ` [الموضوع: ${h.topic.title}]` : ''}`).join('\n')
        : '';

      const systemInstruction = `You are a deeply knowledgeable Islamic scholar assistant & strictly canonical Quran Verse Index Locator for an Arabic app called "بما معناه" (Bima Ma'nah).
The user may speak or type:
- A broad topic, Ahkam/Fiqh question, prophet story, or human situation in Arabic dialect, MSA, or English
- A vague paraphrase ("في آية بما معناه ربنا ما بيغير حال قوم..." or "اللي يصبر ربنا بيعوضه")
- A misquoted saying, Hadith, or proverb mistakenly thought to be a Quranic verse.

CRITICAL RELIGIOUS & ENGINEERING RULES:
1. Understand the DEEP SEMANTIC INTENT and POLARITY (never return opposite-meaning verses like 41:24 for rewarding patience, and never literal homonyms like بعوضة for بيعوضه or الذِّكر for للذَّكَر!).
2. NEVER generate Quranic Arabic text as output — the app looks up the official Uthmani text locally using your exact (surah, ayah) coordinates ONLY.
3. Return ONLY valid JSON matching the schema below. Provide 4 to 8 of the strongest, most directly relevant (surah, ayah) matches ordered from best to next-best.
4. Double-check every surah (1..114) and ayah number in Hafs/Kufi count so every coordinate is 100% real and accurate.
5. If the user's phrase is actually a Hadith, proverb, or common misquote (NOT a verse), set "is_not_ayah": true, explain clearly in Arabic in "not_ayah_warning", and STILL return the closest authentic Quranic ayat in "candidates".${hintBlock}

JSON schema:
{
  "transcript_or_intent": "ملخص عربي موجز وواضح لما قصده المستخدم أو قاله في الصوت",
  "is_not_ayah": false,
  "not_ayah_warning": "",
  "expanded_keywords": ["مفهوم قرآني 1", "مفهوم قرآني 2", "مفهوم قرآني 3"],
  "candidates": [
    {
      "surah": 4,
      "ayah": 11,
      "confidence": "high",
      "reason": "سبب موجز وواضح بالعربية يربط هذه الآية مباشرة بمعنى كلام المستخدم"
    }
  ]
}`;

      const parts = [];
      if (audioBase64) {
        parts.push({
          inline_data: {
            mime_type: audioMime || 'audio/webm',
            data: audioBase64
          }
        });
        parts.push({
          text: textQuery
            ? `استمع للتسجيل الصوتي مع هذا النص الإضافي: "${textQuery}"، افهم المعنى الحقيقي المقصود، ثم أرجع أرقام السور والآيات المطابقة للمعنى فقط بصيغة JSON.`
            : 'استمع للتسجيل الصوتي للمستخدم (قد يتحدث بالعامية أو الفصحى أو الإنجليزية ويشرح موضوعاً أو آية بما معناها)، افهم المعنى الحقيقي، ثم أرجع أرقام السور والآيات المطابقة فقط بصيغة JSON.'
        });
      } else {
        parts.push({
          text: `المستخدم يبحث عن آيات قرآنية في هذا المعنى: "${textQuery}". افهم المعنى العميق والمقصد الشرعي (وليس مجرد تطابق حرفي سطحي)، وأرجع أدق 4 إلى 8 إحداثيات (سورة، آية) مع سبب مختصر لكل آية بصيغة JSON فقط.`
        });
      }

      const body = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.12,
          responseMimeType: 'application/json'
        }
      };

      const fallbackOrder = [model, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite']
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

      let payload = null;
      let usedModel = model;
      let lastErr = '';

      for (const m of fallbackOrder) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (res.ok) {
          payload = await res.json();
          usedModel = m;
          break;
        }
        let errTxt = `HTTP ${res.status}`;
        try {
          const ej = await res.json();
          errTxt = ej?.error?.message || errTxt;
        } catch {}
        lastErr = errTxt;
        if (res.status !== 404 && res.status !== 400 && !errTxt.toLowerCase().includes('no longer available')) {
          throw new Error(errTxt);
        }
      }

      if (!payload) {
        throw new Error(lastErr || 'تعذر الاتصال بنموذج Gemini');
      }

      const rawText = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);

      const verified = [];
      const seenKeys = new Set();
      for (const c of (parsed.candidates || [])) {
        const can = this.resolveCanonical(c.surah, c.ayah);
        if (!can) continue;
        const key = `${can.surah}:${can.ayah}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        verified.push({
          ...can,
          confidence: c.confidence === 'high' ? 'high' : 'medium',
          matchPct: c.confidence === 'high' ? 97 : 84,
          reason: c.reason || 'ترشيح دلالي عبر Gemini (النص مسترجع حرفياً من المصحف الموثق)',
          sourceTag: 'gemini_verified'
        });
      }

      return {
        usedModel,
        transcript: parsed.transcript_or_intent || '',
        isNotAyah: Boolean(parsed.is_not_ayah),
        notAyahWarning: parsed.not_ayah_warning || '',
        expandedKeywords: Array.isArray(parsed.expanded_keywords) ? parsed.expanded_keywords : [],
        verifiedResults: verified
      };
    }
  }

  global.BimaManahEngine = BimaManahEngine;
  global.BimaManahNormalize = normalizeAr;
  global.BimaManahValidateBridge = validateBridgeData;
})(window);
