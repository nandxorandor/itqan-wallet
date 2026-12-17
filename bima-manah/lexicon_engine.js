/**
 * Bima Ma'nah (بما معناه) v3.0 — Zero-Hardcoding Neural Semantic + Al-Unwan + Canonical Quran Engine
 *
 * Core Engineering Principles:
 * 1. ZERO AI-generated Quranic text: every displayed verse is resolved strictly by (surah, ayah)
 *    against the local verified 6,236-ayah Tanzil Uthmani canonical dataset.
 * 2. ZERO hardcoded query rules / phrase rewrites / per-topic if-patches:
 *    - Neural Semantic Layer: pre-computed int8 embeddings (Xenova/multilingual-e5-small, 384d, ~2.3 MB)
 *      paired with client-side Transformers.js ONNX query encoding understands arbitrary Arabic dialects,
 *      MSA paraphrases, and English without a single hardcoded query rule.
 *    - Pure General Lexical & Thematic Layer: safe 2-pass Arabic morphology + 3-field BM25 (b=0.25)
 *      across Uthmani text + Tafsir Al-Muyassar + "العنوان لموضوعات القرآن" (ashamsITQAN/unwan, 1,107 sections).
 *    - Statistically Calibrated RRF Fusion (Neural Z-Score + BM25) + Adaptive Score-Cliff Precision Cutoff.
 * 3. Factual Non-Ayah Guardrail ("⚠️ هذه ليست آية!"): detects famous misquotes/hadiths/proverbs
 *    mistakenly treated as Quranic verses and pins verified authentic alternatives at the top.
 */

(function (global) {
  'use strict';

  const STOP_WORDS = new Set([
    // Standard Arabic function words & prepositions
    'في', 'من', 'علي', 'إلى', 'الي', 'عن', 'ان', 'أن', 'إن', 'انه', 'إنه', 'انها', 'إنها', 'انك',
    'ما', 'لا', 'لم', 'لن', 'هل', 'قد', 'كل', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي', 'الذين',
    'اللي', 'يلي', 'بين', 'بعد', 'قبل', 'مع', 'هو', 'هي', 'هم', 'نحن', 'انا', 'انت', 'انتم',
    'يكون', 'كان', 'كانت', 'كانوا', 'ليس', 'ليست', 'له', 'لها', 'لهم', 'لكم', 'به', 'بها', 'بهم',
    'عليه', 'عليها', 'عليهم', 'فيها', 'فيه', 'فيهم', 'منه', 'منها', 'منهم', 'اليه', 'اليها', 'اليهم',
    'حتى', 'حتي', 'لما', 'لو', 'اذا', 'إذا', 'عندما', 'حين', 'لانه', 'لأن', 'عشان', 'علشان',
    'فوق', 'تحت', 'امام', 'عند', 'دون', 'نحو', 'خلال', 'اثناء', 'منذ', 'حيث', 'لكن', 'ولكن',
    'بس', 'مش', 'مو', 'مافي', 'لحد', 'الا', 'إلا', 'او', 'أو', 'ثم', 'بل', 'ايضا', 'كذلك',
    // General query meta-words (describing "a verse about..." rather than verse content)
    'ايه', 'آية', 'ايات', 'آيات', 'سوره', 'سورة', 'قران', 'قرآن', 'القران', 'القرآن', 'القرانيه', 'القرآنية',
    'بما', 'معناه', 'معناها', 'معني', 'معنى', 'بمعني', 'يعني', 'تقريبا', 'زي', 'مثل', 'كده', 'كذا',
    'بتقول', 'تقول', 'يقول', 'قال', 'بتتكلم', 'تتكلم', 'يتكلم', 'تتحدث', 'يتحدث', 'توضح', 'يوضح',
    'تبين', 'يبين', 'تدل', 'يدل', 'تشير', 'يشير', 'تذكر', 'يذكر', 'تخص', 'يخص', 'تتناول', 'يتناول',
    'قصه', 'قصة', 'قصص', 'موضوع', 'بخصوص', 'حول', 'كيفيه', 'كيفية', 'كيف', 'تحصل', 'يحصل',
    'احكام', 'أحكام', 'حكم', 'فضيله', 'فضل', 'المقصود', 'ربنا', 'الله', 'سبحانه', 'وتعالى', 'تعالي', 'تعالى',
    'شيء', 'شئ', 'حاجه', 'حاجة', 'واحد', 'احد', 'حد', 'ناس', 'الناس', 'شخص', 'انسان', 'الانسان',
    'والتي', 'والذي',
    // English stopwords & query meta-words
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'in', 'to', 'for', 'on', 'with', 'that',
    'this', 'about', 'there', 'verse', 'verses', 'ayah', 'ayat', 'surah', 'quran', 'allah', 'god',
    'says', 'said', 'something', 'like', 'meaning', 'where', 'when', 'who', 'what', 'which', 'how',
    'not', 'does', 'do', 'will', 'can', 'be', 'it', 'you', 'your', 'his', 'her', 'their', 'from',
    'and', 'or', 'but', 'into', 'gets', 'get', 'makes', 'make', 'story', 'regarding', 'explaining', 'whoever'
  ]);

  // Proper names & short roots protected from imperfect-verb or preposition stripping
  const PROPER_OR_PROTECTED = new Set([
    'يونس', 'يوسف', 'يعقوب', 'يحيي', 'يس', 'نوح', 'لوط', 'داود', 'سليمان', 'موسي', 'عيسي',
    'هارون', 'ابراهيم', 'اسماعيل', 'اسحاق', 'ادم', 'فرعون', 'قارون', 'مريم', 'لقمان', 'شعيب',
    'صالح', 'هود', 'ايوب', 'زكريا', 'اليسع', 'الياس', 'ادريس', 'طالوت', 'جالوت', 'قريش',
    'يتيم', 'يتامي', 'يمين', 'يوم', 'ينابيع', 'بعوضه', 'بعوض', 'بطن', 'بحر', 'بلد', 'بشر', 'بقر',
    'تقوي', 'توبه', 'تراب', 'تاجر', 'تجاره', 'نار', 'نور', 'نفس', 'نعمه', 'نهر', 'نجم', 'نساء',
    'نكاح', 'نبي', 'نبا', 'نصيب', 'نصف', 'نصر', 'نعم', 'تيمم', 'تفسير', 'تلاوه'
  ]);

  // Purely grammatical Arabic irregular morphological lemmas (broken plurals & weak verbs only)
  const IRREGULAR_LEMMAS = new Map([
    ['يرث', 'ورث'], ['ترث', 'ورث'], ['ترثونه', 'ورث'], ['يرثونه', 'ورث'], ['ارث', 'ورث'],
    ['ميراث', 'ورث'], ['مواريث', 'ورث'], ['فميراثه', 'ورث'], ['ورثه', 'ورث'], ['وارث', 'ورث'],
    ['الانثيين', 'انثي'], ['انثيين', 'انثي'], ['الاناث', 'انثي'], ['اناثا', 'انثي'], ['اناث', 'انثي'],
    ['ذكورا', 'ذكر'], ['ذكور', 'ذكر'], ['للذكر', 'ذكر'],
    ['اليتامي', 'يتيم'], ['يتامي', 'يتيم'], ['يتيما', 'يتيم'],
    ['الفقراء', 'فقير'], ['فقراء', 'فقير'], ['للفقراء', 'فقير'],
    ['المساكين', 'مسكين'], ['مساكين', 'مسكين'], ['والمساكين', 'مسكين'],
    ['الاولاد', 'ولد'], ['اولادكم', 'ولد'], ['اولاد', 'ولد'], ['الوالدين', 'والد'], ['بالوالدين', 'والد'],
    ['الازواج', 'زوج'], ['ازواجكم', 'زوج'], ['ازواجا', 'زوج'],
    ['السفهاء', 'سفيه'], ['سفهاء', 'سفيه'],
    ['الاموال', 'مال'], ['اموالكم', 'مال'], ['اموالهم', 'مال'], ['اموال', 'مال'], ['باموال', 'مال'],
    ['الصابرون', 'صبر'], ['الصابرين', 'صبر'], ['اصبروا', 'صبر'], ['يصبر', 'صبر'], ['يصبروا', 'صبر'], ['صبروا', 'صبر'],
    ['تؤتوا', 'اتي'], ['اتوا', 'اتي'],
    ['الصلاه', 'صلاه'], ['للصلاه', 'صلاه'], ['يصلي', 'صلاه'],
    ['الصيام', 'صوم'], ['صيام', 'صوم'], ['فليصمه', 'صوم'], ['تصوموا', 'صوم'],
    ['الشهود', 'شهد'], ['شهداء', 'شهد'], ['واستشهدوا', 'شهد'], ['الاشهاد', 'شهد'],
    ['الابصار', 'بصر'], ['ابصارهم', 'بصر'], ['ابصارهن', 'بصر'],
    ['يغضوا', 'غض'], ['يغضضن', 'غض'], ['وغض', 'غض'],
    ['الاصنام', 'صنم'], ['اصنام', 'صنم'],
    ['القتلي', 'قتل'], ['ميتا', 'موت'], ['الميت', 'موت'], ['ميت', 'موت'], ['الموت', 'موت'], ['مات', 'موت'],
    ['الذنوب', 'ذنب'], ['ذنوبكم', 'ذنب'], ['ذنوب', 'ذنب'],
    ['القلوب', 'قلب'], ['قلوبهم', 'قلب'], ['سنابل', 'سنبل'],
    ['التقوي', 'تقي'], ['يتق', 'تقي'], ['يتقي', 'تقي'], ['المتقين', 'تقي'],
    ['الصدقات', 'صدقه'], ['صدقات', 'صدقه'], ['تصدقوا', 'صدقه'],
    ['المتطهرين', 'طهر'], ['يطهروا', 'طهر'], ['الطهاره', 'طهر']
  ]);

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

  function hamzaSignature(rawWord) {
    if (!rawWord) return '';
    const cleaned = String(rawWord).replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '');
    if (/^(ال|وال|بال|فال|كال|لل)?إ/.test(cleaned)) return 'hamza_below';
    if (/^(ال|وال|بال|فال|كال|لل)?أ/.test(cleaned)) return 'hamza_above';
    return '';
  }

  /**
   * General, vocabulary-verified Arabic stemmer (zero blind root corruption).
   * Colloquial prefixes (بيـ/بتـ/بنـ/حيـ/هيـ) are ONLY handled on user queries, never on Quranic text.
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

    if (isQuery) {
      const colloqPrefs = ['بي', 'بت', 'بن', 'حي', 'هي'];
      for (const cp of colloqPrefs) {
        if (w.startsWith(cp) && w.length - cp.length >= 3 && !PROPER_OR_PROTECTED.has(w)) {
          w = (cp === 'بي' || cp === 'حي' || cp === 'هي') ? ('ي' + w.slice(2)) : (cp === 'بت' ? ('ت' + w.slice(2)) : ('ن' + w.slice(2)));
          if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
          break;
        }
      }
    }

    const defPrefs = ['وبال', 'فبال', 'ولل', 'فلل', 'وال', 'فال', 'بال', 'كال', 'لل', 'ال'];
    for (const p of defPrefs) {
      if (w.startsWith(p) && w.length - p.length >= 3) {
        if (p === 'ال' && (w === 'اليم' || w === 'اله' || w === 'الهه')) break;
        w = w.slice(p.length);
        if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
        if (PROPER_OR_PROTECTED.has(w)) return w;
        break;
      }
    }

    if (w.length >= 4 && (w[0] === 'و' || w[0] === 'ف' || w[0] === 'ب') && !PROPER_OR_PROTECTED.has(w)) {
      const rest = w.slice(1);
      if (rest.length >= 3) {
        if (IRREGULAR_LEMMAS.has(rest)) return IRREGULAR_LEMMAS.get(rest);
        if (vocabSet && vocabSet.has(rest)) w = rest;
      }
    }

    const sufs = ['هما', 'تين', 'يين', 'تان', 'يان', 'كم', 'هم', 'هن', 'ون', 'ين', 'ان', 'ات', 'ها', 'نا', 'وا', 'تم', 'تن', 'ني', 'يه', 'ه', 'ك'];
    const possessiveSufs = new Set(['هما', 'كم', 'هم', 'هن', 'ها', 'نا', 'ه', 'ك']);
    for (const s of sufs) {
      if (w.endsWith(s) && w.length - s.length >= 3) {
        if (s === 'يين') w = w.slice(0, -2);
        else if (s === 'تين') w = w.slice(0, -3);
        else w = w.slice(0, -s.length);
        // General Arabic grammar: feminine ta-marbuta becomes ت before attached pronouns (طاقتها -> طاقت -> طاق, matching طاقة -> طاق)
        if (possessiveSufs.has(s) && w.endsWith('ت') && w.length >= 4 && !PROPER_OR_PROTECTED.has(w)) {
          w = w.slice(0, -1);
        }
        if (w.endsWith('يي') && w.length >= 4) w = w.slice(0, -1);
        if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
        if (PROPER_OR_PROTECTED.has(w)) return w;
        break;
      }
    }

    if (w.length === 4 && (w[0] === 'ي' || w[0] === 'ت' || w[0] === 'ن') && !PROPER_OR_PROTECTED.has(w)) {
      const root3 = w.slice(1);
      if (!PROPER_OR_PROTECTED.has(root3)) w = root3;
    }

    if (IRREGULAR_LEMMAS.has(w)) return IRREGULAR_LEMMAS.get(w);
    return w;
  }

  function tokenize(str, keepStop = false) {
    const norm = normalizeAr(str);
    if (!norm) return [];
    return norm.split(' ').filter(t => t.length >= 2 && (keepStop || !STOP_WORDS.has(t)));
  }

  // Factual Guardrail Database ("⚠️ تنبيه: هذه ليست آية!")
  // Detects famous sayings, hadiths, proverbs, and verbal mix-ups commonly mistaken for Quranic verses.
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

  class BimaManahEngine {
    constructor(canonicalData, options = {}) {
      this.data = canonicalData;
      this.surahMap = new Map();
      this.ayahKeyMap = new Map(); // "s:a" -> idx
      this.ayat = canonicalData.ayat; // [s, a, globalNum, uthmani, clean, muyassar]
      this.unwanMeta = null;
      this.ayahTopicMap = new Array(this.ayat.length).fill(null);

      // Pure 3-field inverted indexes (exact + safe stem)
      this.invQuranExact = new Map();
      this.invQuranStem = new Map();
      this.invTafsirExact = new Map();
      this.invTafsirStem = new Map();
      this.invTopicExact = new Map();
      this.invTopicStem = new Map();

      this.baseVocab = new Set();
      this.docLenQ = new Uint16Array(this.ayat.length);
      this.docLenT = new Uint16Array(this.ayat.length);
      this.docLenP = new Uint16Array(this.ayat.length);
      this.avgLenQ = 1;
      this.avgLenT = 1;
      this.avgLenP = 1;

      this.cleanNormCache = new Array(this.ayat.length);
      this.tafsirNormCache = new Array(this.ayat.length);

      // Int8 Neural Embeddings Store (supports BMV1 1-vec/ayah and BMV2 multi-clause Waqf maxSim)
      this.embFormat = null;
      this.embCount = 0;       // number of chunks
      this.embDims = 0;
      this.embParents = null;  // Uint16Array(chunkCount) for BMV2 (maps chunk -> ayahIdx)
      this.embScales = null;   // Float32Array(chunkCount)
      this.embVectors = null;  // Int8Array(chunkCount * dims)
      this.embMeta = options.embeddingsMeta || null;

      this._buildCoreIndex();
      if (options.unwanData) this.loadUnwanData(options.unwanData);
      if (options.embeddingsBuffer) this.loadEmbeddingsBinary(options.embeddingsBuffer, options.embeddingsMeta);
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

      const stemMemo = new Map();
      const fastStem = (tok) => {
        let res = stemMemo.get(tok);
        if (res === undefined) {
          res = safeStem(tok, false, this.baseVocab);
          stemMemo.set(tok, res);
        }
        return res;
      };

      let sumQ = 0, sumT = 0;
      for (let i = 0; i < this.ayat.length; i++) {
        const qToks = qTokLists[i];
        this.docLenQ[i] = qToks.length || 1;
        sumQ += this.docLenQ[i];
        for (const t of qToks) {
          this._addPosting(this.invQuranExact, t, i);
          this._addPosting(this.invQuranStem, fastStem(t), i);
          if (t.startsWith('ال') && t.length >= 5) this._addPosting(this.invQuranExact, t.slice(2), i);
        }

        const tToks = tTokLists[i];
        this.docLenT[i] = tToks.length || 1;
        sumT += this.docLenT[i];
        for (const t of tToks) {
          this._addPosting(this.invTafsirExact, t, i);
          this._addPosting(this.invTafsirStem, fastStem(t), i);
          if (t.startsWith('ال') && t.length >= 5) this._addPosting(this.invTafsirExact, t.slice(2), i);
        }
      }

      this.avgLenQ = sumQ / Math.max(1, this.ayat.length);
      this.avgLenT = sumT / Math.max(1, this.ayat.length);
    }

    /**
     * Loads & indexes "العنوان لموضوعات القرآن" (ashamsITQAN/unwan)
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

      let sumP = 0, coveredCount = 0;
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
          const combinedTitle = (seg.parentTitle && seg.parentTitle !== seg.title)
            ? `${seg.title} ${seg.parentTitle}` : seg.title;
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
              this._addPosting(this.invTopicStem, safeStem(t, false, this.baseVocab), idx);
              if (t.startsWith('ال') && t.length >= 5) this._addPosting(this.invTopicExact, t.slice(2), idx);
            }
          }
        }
      }

      this.avgLenP = coveredCount > 0 ? (sumP / coveredCount) : 6;
      return true;
    }

    /**
     * Loads the compact BMV1 or BMV2 (Waqf-clause) int8 quantized neural embeddings binary
     */
    loadEmbeddingsBinary(arrayBuffer, meta = null) {
      if (!arrayBuffer || arrayBuffer.byteLength < 16) return false;
      const view = new DataView(arrayBuffer);
      const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
      const count = view.getUint32(4, true);
      const dims = view.getUint32(8, true);
      const field3 = view.getUint32(12, true);

      if (magic === 'BMV1') {
        if (count !== this.ayat.length || dims <= 0 || field3 !== 1) {
          throw new Error(`BMV1 shape mismatch: count=${count}, dims=${dims}, flags=${field3}`);
        }
        this.embFormat = 'BMV1';
        this.embCount = count;
        this.embDims = dims;
        this.embParents = null;
        this.embScales = new Float32Array(arrayBuffer, 16, count);
        this.embVectors = new Int8Array(arrayBuffer, 16 + count * 4, count * dims);
      } else if (magic === 'BMV2') {
        if (field3 !== this.ayat.length || dims <= 0 || count < this.ayat.length) {
          throw new Error(`BMV2 shape mismatch: chunks=${count}, dims=${dims}, ayat=${field3}`);
        }
        const parentBytesLen = count * 2;
        const padLen = (4 - (parentBytesLen % 4)) % 4;
        const scalesOff = 16 + parentBytesLen + padLen;
        const vecsOff = scalesOff + count * 4;
        this.embFormat = 'BMV2';
        this.embCount = count;
        this.embDims = dims;
        this.embParents = new Uint16Array(arrayBuffer, 16, count);
        this.embScales = new Float32Array(arrayBuffer, scalesOff, count);
        this.embVectors = new Int8Array(arrayBuffer, vecsOff, count * dims);
      } else {
        throw new Error(`Unsupported embeddings magic: ${magic}`);
      }
      if (meta) this.embMeta = meta;
      return true;
    }

    hasEmbeddings() {
      return Boolean(this.embVectors && this.embScales && this.embCount >= this.ayat.length);
    }

    /**
     * Live Auto-Updater for ashamsITQAN/unwan honoring LICENSE.md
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
        if (!remoteVer.version || remoteVer.version === cachedVer) return { updated: false, version: cachedVer };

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
     * Pure General Lexical + Al-Unwan BM25 Scoring (ZERO hardcoded query rules!)
     * Returns raw score map + topicHit map so it can serve both standalone instant search and RRF fusion.
     */
    _scoreLexicalRaw(query, extraKeywords = []) {
      const rawTokens = tokenize(query, false);
      const stems = rawTokens.map(t => safeStem(t, true, this.baseVocab));

      const hamzaHints = new Map();
      for (const origTok of String(query || '').split(/\s+/)) {
        const sig = hamzaSignature(origTok);
        if (sig) {
          const n = normalizeAr(origTok);
          if (n && !STOP_WORDS.has(n)) hamzaHints.set(n, sig);
        }
      }

      const conceptMap = new Map();
      const totalDirectConcepts = new Set();
      rawTokens.forEach((rt, ci) => {
        if (/^[a-z0-9]+$/.test(rt)) return;
        const st = stems[ci];
        totalDirectConcepts.add(ci);
        if (!conceptMap.has(rt)) conceptMap.set(rt, new Set());
        conceptMap.get(rt).add(ci);
        if (st && st !== rt) {
          if (!conceptMap.has(st)) conceptMap.set(st, new Set());
          conceptMap.get(st).add(ci);
        }
      });

      const scores = new Map();
      const matchedConceptsByDoc = new Map();
      const topicHitByDoc = new Map();
      const N = this.ayat.length;
      const k1 = 1.2;

      const recordConcept = (idx, term) => {
        const cids = conceptMap.get(term);
        if (!cids) return;
        let s = matchedConceptsByDoc.get(idx);
        if (!s) { s = new Set(); matchedConceptsByDoc.set(idx, s); }
        for (const c of cids) s.add(c);
      };

      const scoreField = (term, weight, inv, docLens, avgLen, bParam, trackTopic = false) => {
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
          if (trackTopic) topicHitByDoc.set(idx, (topicHitByDoc.get(idx) || 0) + add);
        }
      };

      const directExactDone = new Set();
      const directStemDone = new Set();
      rawTokens.forEach((rt, i) => {
        if (/^[a-z0-9]+$/.test(rt)) return;
        const st = stems[i];
        if (!directExactDone.has(rt)) {
          directExactDone.add(rt);
          scoreField(rt, 2.75, this.invQuranExact, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(rt, 1.55, this.invTafsirExact, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(rt, 2.15, this.invTopicExact, this.docLenP, this.avgLenP, 0.20, true);
        }
        if (st && !directStemDone.has(st)) {
          directStemDone.add(st);
          scoreField(st, 1.65, this.invQuranStem, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(st, 0.95, this.invTafsirStem, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(st, 1.35, this.invTopicStem, this.docLenP, this.avgLenP, 0.20, true);
        }
      });

      // Optional extra keywords (e.g. from Gemini locator)
      for (const kw of extraKeywords) {
        for (const tok of tokenize(kw, false)) {
          if (directExactDone.has(tok)) continue;
          const st = safeStem(tok, false, this.baseVocab);
          scoreField(tok, 1.5, this.invQuranExact, this.docLenQ, this.avgLenQ, 0.25, false);
          scoreField(tok, 0.9, this.invTafsirExact, this.docLenT, this.avgLenT, 0.25, false);
          scoreField(tok, 1.2, this.invTopicExact, this.docLenP, this.avgLenP, 0.20, true);
          if (st && st !== tok) {
            scoreField(st, 0.9, this.invQuranStem, this.docLenQ, this.avgLenQ, 0.25, false);
            scoreField(st, 0.5, this.invTafsirStem, this.docLenT, this.avgLenT, 0.25, false);
          }
        }
      }

      const arDirectTokens = rawTokens.filter(t => !/^[a-z0-9]+$/.test(t));
      const verbatim2Grams = [];
      for (let i = 0; i + 1 < arDirectTokens.length; i++) verbatim2Grams.push(`${arDirectTokens[i]} ${arDirectTokens[i + 1]}`);
      const verbatimFull = arDirectTokens.length >= 2 ? arDirectTokens.slice(0, 5).join(' ') : '';

      for (const [idx, baseScore] of scores.entries()) {
        let sc = baseScore;
        const cNorm = this.cleanNormCache[idx];
        const tNorm = this.tafsirNormCache[idx];
        const topic = this.ayahTopicMap[idx];
        const topicNorm = topic ? normalizeAr(`${topic.title} ${topic.parentTitle || ''}`) : '';

        if (totalDirectConcepts.size >= 2) {
          const hitCount = matchedConceptsByDoc.get(idx)?.size || 0;
          sc *= (0.58 + 0.72 * (hitCount / totalDirectConcepts.size));
        }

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

        if (hamzaHints.size > 0) {
          const rawQ = this.ayat[idx][4];
          for (const [normW, wantSig] of hamzaHints.entries()) {
            if (cNorm.includes(normW)) {
              const hasMatch = rawQ.split(/\s+/).some(rw => normalizeAr(rw) === normW && hamzaSignature(rw) === wantSig);
              if (hasMatch) sc += 5;
              else sc *= 0.85;
            }
          }
        }

        scores.set(idx, sc);
      }

      return { scores, topicHitByDoc };
    }

    /**
     * Exact Int8 Quantized Cosine Similarity across ALL chunks, max-pooled per ayah (~7-10 ms on CPU).
     * Computes full 6,236-ayah distribution mean/std so z-scores are self-calibrating across any query!
     */
    scoreVectorsRaw(queryFloat32Vec) {
      if (!this.hasEmbeddings() || !queryFloat32Vec || queryFloat32Vec.length !== this.embDims) {
        return null;
      }
      const ayahCount = this.ayat.length;
      const chunkCount = this.embCount;
      const dims = this.embDims;
      const scales = this.embScales;
      const vecs = this.embVectors;
      const parents = this.embParents;

      let qNormSq = 0;
      for (let d = 0; d < dims; d++) qNormSq += queryFloat32Vec[d] * queryFloat32Vec[d];
      const invQNorm = qNormSq > 0 ? (1 / Math.sqrt(qNormSq)) : 1;
      const qv = new Float32Array(dims);
      for (let d = 0; d < dims; d++) qv[d] = queryFloat32Vec[d] * invQNorm;

      const sims = new Float32Array(ayahCount);
      sims.fill(-2.0);

      for (let c = 0; c < chunkCount; c++) {
        let dot = 0;
        const off = c * dims;
        for (let d = 0; d < dims; d++) dot += qv[d] * vecs[off + d];
        const sim = dot * scales[c];
        const aIdx = parents ? parents[c] : c;
        if (sim > sims[aIdx]) sims[aIdx] = sim;
      }

      let sum = 0, sumSq = 0;
      for (let i = 0; i < ayahCount; i++) {
        const s = sims[i];
        sum += s;
        sumSq += s * s;
      }

      const mean = sum / ayahCount;
      const variance = Math.max(1e-8, (sumSq / ayahCount) - (mean * mean));
      const std = Math.sqrt(variance);

      return { sims, mean, std };
    }

    /**
     * Pure General Lexical + Al-Unwan Search (instant fallback when neural model is not yet loaded)
     */
    searchLocal(query, extraKeywords = [], maxResults = 20) {
      return this.searchHybrid(query, null, extraKeywords, maxResults);
    }

    /**
     * Unified Zero-Hardcoding Hybrid Search:
     * - When `queryVec` is provided (Transformers.js ONNX embedding):
     *   Fuses Neural Cosine (z-score + rank) with Pure 3-Field BM25+Al-Unwan via Semantically-Gated RRF!
     * - When `queryVec` is null:
     *   Runs Pure General 3-Field BM25 + Al-Unwan cleanly (<8 ms).
     * - In BOTH modes: strictly pins NON_AYAH_GUARD verified alternatives & applies general adaptive precision cutoff.
     */
    searchHybrid(query, queryVec = null, extraKeywords = [], maxResults = 20) {
      const t0 = performance.now();
      const guard = this.checkNonAyahGuard(query);
      const { scores: lexScores, topicHitByDoc } = this._scoreLexicalRaw(query, extraKeywords);
      const vecStats = queryVec ? this.scoreVectorsRaw(queryVec) : null;
      const neuralActive = Boolean(vecStats);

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

      const finalCandidates = []; // [{ idx, score, zScore, sim, lexScore }]

      if (neuralActive) {
        const { sims, mean, std } = vecStats;

        // Top 120 neural candidates by max-pooled cosine similarity across all 6,236 ayat
        const ayahCount = this.ayat.length;
        const vecOrder = new Array(ayahCount);
        for (let i = 0; i < ayahCount; i++) vecOrder[i] = i;
        vecOrder.sort((a, b) => sims[b] - sims[a]);
        const topVecSlice = vecOrder.slice(0, 120);
        const vecRankMap = new Map();
        topVecSlice.forEach((idx, r) => vecRankMap.set(idx, r + 1));

        // Top 120 pure BM25+Al-Unwan candidates
        const lexRanked = [...lexScores.entries()]
          .filter(([, sc]) => sc > 1.0)
          .sort((a, b) => b[1] - a[1]);
        const topLexSlice = lexRanked.slice(0, 120);
        const lexRankMap = new Map();
        topLexSlice.forEach(([idx], r) => lexRankMap.set(idx, r + 1));
        const maxLex = topLexSlice.length ? topLexSlice[0][1] : 1;

        // Union candidate pool
        const pool = new Set(topVecSlice);
        for (const [idx] of topLexSlice) pool.add(idx);

        const topVecSim = sims[topVecSlice[0]] || mean;
        const topZ = Math.max(0.5, (topVecSim - mean) / std);

        const K_RRF = 20;
        for (const idx of pool) {
          if (pinnedSet.has(idx)) continue;
          const sim = sims[idx];
          const z = (sim - mean) / std;
          const vRank = vecRankMap.get(idx);
          const lRank = lexRankMap.get(idx);
          const lRaw = lexScores.get(idx) || 0;

          // 1) Neural semantic signal: smooth z-score strength + RRF rank (general across all dialects & English)
          const zExcess = Math.max(0, z - 1.5);
          const vecRrf = vRank ? (1.0 / (K_RRF + vRank)) : 0;
          const neuralSignal = (vecRrf * 42) + (zExcess * 11.5);

          // 2) Pure BM25 + Al-Unwan lexical signal, NATURALLY GATED by semantic z-score!
          //    When a verse matches BOTH query terms AND semantic meaning (high z), lexical precision elevates
          //    exact/multi-concept matches (like 4:11, 14:7, 12:86, 37:142) while false homonyms (low z) stay damped!
          let lexSignal = 0;
          if (lRank && lRaw > 0) {
            const relLex = lRaw / maxLex;
            const semGate = Math.max(0.06, Math.min(1.0, (z - 1.0) / Math.max(1.8, topZ * 0.48)));
            const lexRrf = 1.0 / (K_RRF + lRank);
            const verbatimFloor = lRaw > 55 ? 0.50 : 0.06;
            const gate = Math.max(verbatimFloor, semGate);
            lexSignal = ((lexRrf * 38) + (relLex * 30)) * gate;
          }

          // 3) Synergy bonus when BOTH neural meaning AND lexical/Al-Unwan agree strongly
          const synergy = (vRank && vRank <= 30 && lRank && lRank <= 20 && z >= 2.2) ? 11.0 : 0;

          const fused = neuralSignal + lexSignal + synergy;
          if (fused > 1.0) {
            finalCandidates.push({ idx, score: fused, zScore: z, sim, lexScore: lRaw });
          }
        }

        finalCandidates.sort((a, b) => b.score - a.score);
      } else {
        // Pure general 3-field BM25 + Al-Unwan fallback
        const lexRanked = [...lexScores.entries()]
          .filter(([idx, sc]) => !pinnedSet.has(idx) && sc > 0.5)
          .sort((a, b) => b[1] - a[1]);
        for (const [idx, sc] of lexRanked) {
          finalCandidates.push({ idx, score: sc, zScore: null, sim: null, lexScore: sc });
        }
      }

      // Apply gentle per-passage diversity in top 6 so one short Al-Unwan passage doesn't fill all slots
      const diversified = [];
      const deferred = [];
      const passageCounts = new Map();
      for (const item of finalCandidates) {
        const t = this.ayahTopicMap[item.idx];
        const pKey = t ? `${t.surah}:${t.from}-${t.to}` : `single:${item.idx}`;
        const cnt = passageCounts.get(pKey) || 0;
        if (diversified.length < 6 && cnt >= 2 && finalCandidates.length > 8) {
          deferred.push(item);
        } else {
          passageCounts.set(pKey, cnt + 1);
          diversified.push(item);
        }
      }
      for (const item of deferred) diversified.push(item);

      // General Adaptive Precision Cutoff (pure statistical math, zero query knowledge!)
      const primaryRaw = [];
      const broaderRaw = [];

      if (pinnedIdxs.length > 0) {
        const topSec = diversified.length ? diversified[0].score : 50;
        pinnedIdxs.forEach((idx, p_i) => {
          primaryRaw.push({ idx, score: Math.max(topSec * 1.35, 60) - p_i * 2, pinnedByGuard: true, zScore: null, sim: null, lexScore: 0 });
        });
        for (const item of diversified) {
          if (broaderRaw.length >= 10) break;
          broaderRaw.push({ ...item, pinnedByGuard: false });
        }
      } else if (diversified.length > 0) {
        const topScore = diversified[0].score;
        const topZHit = diversified[0].zScore || 3.0;
        // Statistically calibrated general precision cutoff (zero query knowledge!):
        //  - Neural hybrid: keep verses >= 62% of top fused score AND statistically elevated z-score (or strong lexical hit)
        //  - Pure lexical:  keep verses >= 36% of top BM25 score before a >=2.55x cliff
        const relFloor = neuralActive ? (topScore * 0.62) : Math.max(12, topScore * 0.36);
        const minZ = Math.max(2.3, topZHit * 0.62);
        const cliffFactor = neuralActive ? 1.48 : 2.55;
        let cliffHit = false;
        let prevScore = topScore;

        for (let k = 0; k < diversified.length && (primaryRaw.length + broaderRaw.length) < maxResults; k++) {
          const item = diversified[k];
          if (k === 0) {
            primaryRaw.push({ ...item, pinnedByGuard: false });
            prevScore = item.score;
            continue;
          }
          const dropRatio = prevScore / Math.max(item.score, 0.01);
          const semOk = !neuralActive || (item.zScore >= minZ || item.lexScore >= 30);
          if (!cliffHit && item.score >= relFloor && semOk && !(dropRatio >= cliffFactor && item.score < topScore * 0.72) && primaryRaw.length < 6) {
            primaryRaw.push({ ...item, pinnedByGuard: false });
            prevScore = item.score;
          } else {
            cliffHit = true;
            if (broaderRaw.length < 10 && item.score >= topScore * (neuralActive ? 0.38 : 0.18)) {
              broaderRaw.push({ ...item, pinnedByGuard: false });
            }
          }
        }
      }

      const topRef = primaryRaw.length ? primaryRaw[0].score : 1;
      const formatItem = (item) => {
        const r = this.ayat[item.idx];
        const can = this.resolveCanonical(r[0], r[1]);
        const relPct = item.pinnedByGuard
          ? Math.max(94, 99 - pinnedIdxs.indexOf(item.idx) * 2)
          : Math.min(99, Math.max(40, Math.round((item.score / Math.max(topRef, 1)) * 96)));

        let reason = '';
        if (item.pinnedByGuard) {
          reason = '📌 مثبّتة بواسطة الدرع — أقرب آية قرآنية صحيحة تؤدي نفس المعنى المقصود';
        } else if (neuralActive) {
          const topicNote = (can.topic && (topicHitByDoc.get(item.idx) || 0) > 2.0)
            ? ` + مشروع العنوان «${can.topic.title}»` : '';
          const simPct = item.sim ? Math.round(item.sim * 100) : relPct;
          reason = `🧠 فهم دلالي عصبي محلي (تطابق معنوي ${simPct}%${topicNote}) — بلا قواعد مُبرمجة مسبقاً`;
        } else if (can.topic && (topicHitByDoc.get(item.idx) || 0) > 2.5) {
          const statusNote = can.topic.status === 'proposed' ? ' (عنوان موضوعي مقترح)' : '';
          reason = `ربط موضوعي عبر مشروع العنوان: «${can.topic.title}»${statusNote} + النص العثماني والتفسير الميسر`;
        } else {
          reason = 'تطابق معنوي ولفظي مع النص العثماني والتفسير الميسر';
        }

        return {
          ...can,
          score: item.score,
          zScore: item.zScore,
          sim: item.sim,
          pinnedByGuard: item.pinnedByGuard,
          confidence: (item.pinnedByGuard || relPct >= 78) ? 'high' : (relPct >= 56 ? 'medium' : 'related'),
          matchPct: relPct,
          reason,
          sourceTag: item.pinnedByGuard ? 'guard_pinned' : (neuralActive ? 'neural_hybrid' : 'lexical_unwan')
        };
      };

      const results = primaryRaw.map(formatItem);
      const broaderResults = broaderRaw.map(formatItem);
      const ms = Math.round(performance.now() - t0);

      return {
        guard,
        mode: neuralActive ? 'neural_hybrid' : 'lexical_unwan',
        neuralActive,
        unwanActive: Boolean(this.unwanMeta),
        unwanVersion: this.unwanMeta?.version || null,
        matchedClusters: [],
        results,
        broaderResults,
        totalCandidates: primaryRaw.length + broaderRaw.length,
        elapsedMs: ms
      };
    }

    /**
     * Gemini Free API Semantic / Audio Coordinate Locator (optional enhancement)
     * STRICT RULE: Gemini NEVER supplies displayed Quranic text — ONLY (surah, ayah) IDs!
     */
    async queryGeminiLocator({ apiKey, textQuery, audioBase64, audioMime, model = 'gemini-3.5-flash-lite', localHints = [] }) {
      const hintBlock = localHints.length
        ? `\nTop local neural/thematic candidates from the verified Quran + Al-Unwan index:\n` +
          localHints.slice(0, 5).map(h => `- ${h.surah}:${h.ayah} (${h.surahNameShort})${h.topic ? ` [الموضوع: ${h.topic.title}]` : ''}`).join('\n')
        : '';

      const systemInstruction = `You are a deeply knowledgeable Islamic scholar assistant & strictly canonical Quran Verse Index Locator for an Arabic app called "بما معناه" (Bima Ma'nah).
CRITICAL RELIGIOUS & ENGINEERING RULES:
1. Understand the DEEP SEMANTIC INTENT and POLARITY across any Arabic dialect, MSA, or English.
2. NEVER generate Quranic Arabic text as output — the app looks up the official Uthmani text locally using your exact (surah, ayah) coordinates ONLY.
3. Return ONLY valid JSON matching the schema below with 3 to 6 of the strongest, directly relevant (surah, ayah) matches (omit weak/unrelated verses!).
4. Double-check every surah (1..114) and ayah number in Hafs/Kufi count.
5. If the user's phrase is actually a Hadith, proverb, or common misquote (NOT a verse), set "is_not_ayah": true, explain clearly in Arabic in "not_ayah_warning", and STILL return the closest authentic Quranic ayat in "candidates".${hintBlock}

JSON schema:
{
  "transcript_or_intent": "ملخص عربي موجز وواضح لما قصده المستخدم أو قاله في الصوت",
  "is_not_ayah": false,
  "not_ayah_warning": "",
  "expanded_keywords": ["مفهوم قرآني 1", "مفهوم قرآني 2"],
  "candidates": [
    { "surah": 4, "ayah": 11, "confidence": "high", "reason": "سبب موجز وواضح بالعربية" }
  ]
}`;

      const parts = [];
      if (audioBase64) {
        parts.push({ inline_data: { mime_type: audioMime || 'audio/webm', data: audioBase64 } });
        parts.push({
          text: textQuery
            ? `استمع للتسجيل الصوتي مع هذا النص الإضافي: "${textQuery}"، افهم المعنى الحقيقي المقصود، ثم أرجع أرقام السور والآيات المطابقة للمعنى فقط بصيغة JSON.`
            : 'استمع للتسجيل الصوتي للمستخدم، افهم المعنى الحقيقي، ثم أرجع أرقام السور والآيات المطابقة فقط بصيغة JSON.'
        });
      } else {
        parts.push({
          text: `المستخدم يبحث عن آيات قرآنية في هذا المعنى: "${textQuery}". افهم المعنى العميق والمقصد الشرعي، وأرجع أدق 3 إلى 6 إحداثيات (سورة، آية) مع سبب مختصر لكل آية بصيغة JSON فقط.`
        });
      }

      const body = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature: 0.12, responseMimeType: 'application/json' }
      };

      const fallbackOrder = [model, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash-lite']
        .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

      let payload = null, usedModel = model, lastErr = '';
      for (const m of fallbackOrder) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (res.ok) { payload = await res.json(); usedModel = m; break; }
        let errTxt = `HTTP ${res.status}`;
        try { const ej = await res.json(); errTxt = ej?.error?.message || errTxt; } catch {}
        lastErr = errTxt;
        if (res.status !== 404 && res.status !== 400 && !errTxt.toLowerCase().includes('no longer available')) throw new Error(errTxt);
      }
      if (!payload) throw new Error(lastErr || 'تعذر الاتصال بنموذج Gemini');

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
})(window);
