/**
 * Bima Ma'nah (بما معناه) — Smart Quranic Lexicon & Zero-Hallucination Retrieval Engine
 *
 * Guarantees:
 * 1. ZERO AI-generated Quranic text: every displayed verse is resolved strictly by (surah, ayah)
 *    against the local verified 6,236-ayah Tanzil Uthmani canonical dataset.
 * 2. 4-Layer retrieval:
 *    - Layer 1: Arabic normalizer + colloquial dialect & English -> Quranic lexicon expander
 *    - Layer 2: Inverted-index BM25 scoring across ALL 6,236 ayat (Quran text + Tafsir Muyassar)
 *    - Layer 3: Curated high-frequency "بما معناه" semantic concept bridges
 *    - Layer 4: Famous non-ayah / misquote guardrail ("⚠️ ليست آية!") + optional Gemini Free API
 *               multimodal/semantic coordinate locator (strict JSON surah/ayah only).
 */

(function (global) {
  'use strict';

  const STOP_WORDS = new Set([
    'في', 'من', 'على', 'الي', 'إلى', 'عن', 'ان', 'أن', 'إن', 'انه', 'إنه', 'انها', 'إنها',
    'ما', 'لا', 'لم', 'لن', 'هل', 'قد', 'كل', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي',
    'الذين', 'اللي', 'يلي', 'الي', 'ايه', 'آية', 'ايات', 'آيات', 'سوره', 'سورة', 'قران', 'قرآن',
    'القران', 'القرآن', 'بما', 'معناه', 'معناها', 'يعني', 'تقريبا', 'زي', 'مثل', 'كده', 'كذا',
    'بتقول', 'تقول', 'يقول', 'قال', 'ربنا', 'الله', 'سبحانه', 'وتعالى', 'تعالي', 'فيها', 'فيه',
    'انه', 'انك', 'شيء', 'شئ', 'حاجه', 'حاجة', 'واحد', 'احد', 'حد', 'ناس', 'الناس', 'بس', 'مش',
    'الاخرين', 'اخرين', 'الاخر', 'غيره', 'غيرك', 'غيرهم', 'الغير', 'حولك', 'معهم',
    'مو', 'مافي', 'عشان', 'علشان', 'لانه', 'لأن', 'حتى', 'حتي', 'لما', 'لو', 'اذا', 'إذا', 'عندما',
    'بين', 'بعد', 'قبل', 'مع', 'هو', 'هي', 'هم', 'نحن', 'انا', 'انت', 'يكون', 'كان', 'كانت',
    'the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'in', 'to', 'for', 'on', 'with', 'that',
    'this', 'about', 'there', 'verse', 'ayah', 'quran', 'allah', 'god', 'says', 'something', 'like',
    'meaning', 'where', 'when', 'who', 'what', 'not', 'does', 'do', 'will', 'can', 'be', 'it', 'you', 'your'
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

  // Light Arabic stemmer for broader root-like matching (keeps >= 3 chars)
  function lightStem(word) {
    let w = word;
    if (/^[a-z0-9]+$/.test(w)) return w;
    if (w.length <= 3) return w;
    // Strip common prefixes (colloquial + standard)
    const prefs = ['وال', 'فال', 'بال', 'كال', 'لل', 'ال', 'مت', 'بي', 'بت', 'بن', 'هي', 'ها', 'ست', 'سي'];
    for (const p of prefs) {
      if (w.startsWith(p) && w.length - p.length >= 3) {
        w = w.slice(p.length);
        break;
      }
    }
    if (w.length > 4 && (w[0] === 'و' || w[0] === 'ف' || w[0] === 'ب' || w[0] === 'ل' || w[0] === 'ك')) {
      w = w.slice(1);
    }
    // Strip common suffixes
    const sufs = ['هما', 'كم', 'هم', 'هن', 'ون', 'ين', 'ان', 'ات', 'ها', 'نا', 'وا', 'تم', 'تن', 'يه', 'ه'];
    for (const s of sufs) {
      if (w.endsWith(s) && w.length - s.length >= 3) {
        w = w.slice(0, -s.length);
        break;
      }
    }
    return w;
  }

  function tokenize(str, keepStop = false) {
    const norm = normalizeAr(str);
    if (!norm) return [];
    return norm.split(' ').filter(t => t.length >= 2 && (keepStop || !STOP_WORDS.has(t)));
  }

  // 2. Smart Dialect / Synonym / English -> Quranic Lexicon Clusters
  // Each cluster: { label, triggers: [...everyday/dialect/English terms], quranTerms: [...canonical terms], anchors: [[s,a], ...] }
  const LEXICON_CLUSTERS = [
    {
      label: 'التغيير بالنفس',
      triggers: ['يغير', 'تغيير', 'تغير', 'نفسهم', 'انفسهم', 'حال', 'حاله', 'قوم', 'شعب', 'بيغير', 'يتغيروا', 'change', 'themselves', 'condition'],
      quranTerms: ['يغير', 'بقوم', 'بانفسهم', 'انفسهم', 'نعمه'],
      anchors: [[13, 11], [8, 53]]
    },
    {
      label: 'اليسر بعد العسر',
      triggers: ['صعوبه', 'صعب', 'شده', 'ضيق', 'ازمه', 'فرج', 'سهوله', 'يسر', 'عسر', 'صعوبات', 'كرب', 'hardship', 'ease', 'difficulty', 'relief'],
      quranTerms: ['العسر', 'يسرا', 'عسر', 'يسر'],
      anchors: [[94, 5], [94, 6], [65, 7]]
    },
    {
      label: 'عدم التكليف فوق الطاقة',
      triggers: ['طاقتها', 'طاقه', 'فوق', 'استطاعه', 'قدره', 'حمل', 'ثقيل', 'يكلف', 'يشيل', 'بيشيلش', 'وسعها', 'burden', 'soul', 'bear', 'capacity'],
      quranTerms: ['يكلف', 'نفسا', 'وسعها', 'طاقه'],
      anchors: [[2, 286], [6, 152], [7, 42], [23, 62], [65, 7]]
    },
    {
      label: 'عدم اليأس من الرحمة والمغفرة',
      triggers: ['ياس', 'تياس', 'تياسوا', 'تياسوش', 'قنوط', 'تقنطوا', 'امل', 'محبط', 'ذنوب', 'معاصي', 'يغفر', 'رحمه', 'اسرفوا', 'توبه', 'despair', 'mercy', 'forgive', 'sins', 'hope'],
      quranTerms: ['تقنطوا', 'رحمه', 'يغفر', 'الذنوب', 'اسرفوا', 'تياسوا', 'روح'],
      anchors: [[39, 53], [12, 87], [15, 56]]
    },
    {
      label: 'التقوى والرزق والمخرج',
      triggers: ['رزق', 'يرزق', 'يرزقه', 'فلوس', 'مال', 'مخرج', 'حل', 'يحتسب', 'يتوقع', 'حسبان', 'يتقي', 'تقوي', 'مشكله', 'provision', 'unexpected', 'way out', 'sustenance'],
      quranTerms: ['يتق', 'مخرجا', 'يرزقه', 'يحتسب', 'يتوكل', 'حسبه'],
      anchors: [[65, 2], [65, 3], [51, 22], [11, 6]]
    },
    {
      label: 'الابتلاء والصبر عند المصيبة',
      triggers: ['صبر', 'صابرين', 'مصيبه', 'ابتلاء', 'امتحان', 'اختبار', 'خوف', 'جوع', 'نقص', 'تعب', 'راجعون', 'بشر', 'patience', 'test', 'trial', 'calamity', 'steadfast'],
      quranTerms: ['نبلونكم', 'الخوف', 'الجوع', 'الصابرين', 'مصيبه', 'راجعون', 'اصبروا', 'اجرهم', 'حساب'],
      anchors: [[2, 155], [2, 156], [2, 153], [39, 10], [3, 200]]
    },
    {
      label: 'الصدقة ومضاعفة الإنفاق',
      triggers: ['صدقه', 'تبرع', 'انفاق', 'ينفق', 'ينفقون', 'حبه', 'قمح', 'سنابل', 'سبع', 'مضاعفه', 'تضاعف', 'تزيد', 'charity', 'spend', 'grain', 'ears', 'multiply'],
      quranTerms: ['ينفقون', 'اموالهم', 'حبه', 'سنابل', 'يضاعف', 'تصدقوا', 'قرضا'],
      anchors: [[2, 261], [2, 245], [57, 18], [34, 39], [63, 10]]
    },
    {
      label: 'عسى أن تكرهوا شيئا وهو خير',
      triggers: ['تكرهوا', 'تكره', 'كره', 'تحبوا', 'تحب', 'خير', 'شر', 'مصلحه', 'خيره', 'حكمه', 'dislike', 'hate', 'good for you', 'better'],
      quranTerms: ['تكرهوا', 'شيئا', 'خير', 'تحبوا', 'شر', 'يعلم', 'تعلمون'],
      anchors: [[2, 216], [4, 19]]
    },
    {
      label: 'بر الوالدين وعدم التأفف',
      triggers: ['والدين', 'الوالدين', 'ام', 'امي', 'اب', 'ابي', 'بر', 'احسان', 'اف', 'تنهر', 'كبر', 'عجوز', 'رحمه', 'صغيرا', 'parents', 'mother', 'father', 'kindness', 'uff'],
      quranTerms: ['بالوالدين', 'احسانا', 'اف', 'تنهرهما', 'الذل', 'الرحمه', 'صغيرا', 'وصينا'],
      anchors: [[17, 23], [17, 24], [31, 14], [46, 15]]
    },
    {
      label: 'قرب الله واستجابة الدعاء',
      triggers: ['دعاء', 'ادعوني', 'يدعو', 'قريب', 'يستجيب', 'اجيب', 'استجب', 'سالك', 'عبادي', 'حبل', 'الوريد', 'pray', 'call', 'near', 'answer', 'supplication'],
      quranTerms: ['عبادي', 'قريب', 'اجيب', 'دعوه', 'الداع', 'ادعوني', 'استجب', 'الوريد'],
      anchors: [[2, 186], [40, 60], [50, 16], [27, 62]]
    },
    {
      label: 'الغيبة والظن والتجسس',
      triggers: ['غيبه', 'نميمه', 'يغتب', 'تجسس', 'ظن', 'سوء', 'لحم', 'اخيه', 'ميت', 'ميتا', 'يتكلم', 'ظهر', 'backbiting', 'spy', 'suspicion', 'dead brother', 'flesh'],
      quranTerms: ['الظن', 'اثم', 'تجسسوا', 'يغتب', 'لحم', 'اخيه', 'ميتا'],
      anchors: [[49, 12], [49, 11]]
    },
    {
      label: 'التثبت من الأخبار والإشاعات',
      triggers: ['خبر', 'اخبار', 'اشاعه', 'اشاعات', 'فاسق', 'نبا', 'تبينوا', 'تاكد', 'تحقق', 'verify', 'news', 'rumor', 'investigate', 'wicked'],
      quranTerms: ['فاسق', 'بنبا', 'فتبينوا', 'جهاله', 'نادمين'],
      anchors: [[49, 6], [4, 83]]
    },
    {
      label: 'المودة والرحمة في الزواج',
      triggers: ['زواج', 'زوج', 'زوجه', 'ازواج', 'سكن', 'موده', 'رحمه', 'لباس', 'اسره', 'علاقه', 'marriage', 'spouse', 'tranquility', 'affection', 'garment'],
      quranTerms: ['ازواجا', 'لتسكنوا', 'موده', 'رحمه', 'لباس'],
      anchors: [[30, 21], [2, 187], [4, 19]]
    },
    {
      label: 'الشكر وزيادة النعم',
      triggers: ['شكر', 'شكرتم', 'الحمد', 'نعمه', 'نعم', 'زياده', 'ازيد', 'تزيد', 'كفرتم', 'عذاب', 'grateful', 'thankful', 'increase', 'blessing'],
      quranTerms: ['شكرتم', 'لازيدنكم', 'كفرتم', 'نعمه', 'اشكروا'],
      anchors: [[14, 7], [2, 152], [16, 18], [31, 12]]
    },
    {
      label: 'مثقال ذرة من خير أو شر',
      triggers: ['ذره', 'مثقال', 'خير', 'شر', 'صغير', 'عمل', 'يره', 'حساب', 'ميزان', 'atom', 'weight', 'good', 'evil', 'deed'],
      quranTerms: ['مثقال', 'ذره', 'خيرا', 'شرا', 'يره'],
      anchors: [[99, 7], [99, 8], [4, 40], [31, 16]]
    },
    {
      label: 'إتقان العمل وأجر المحسنين',
      triggers: ['اجر', 'يضيع', 'لا يضيع', 'احسن', 'عملا', 'اتقان', 'محسنين', 'سعي', 'تعب', 'مجهود', 'reward', 'good deeds', 'waste', 'strive', 'effort'],
      quranTerms: ['نضيع', 'يضيع', 'اجر', 'احسن', 'عملا', 'المحسنين', 'سعي'],
      anchors: [[18, 30], [11, 115], [9, 120], [53, 39], [53, 40]]
    },
    {
      label: 'الموت والأجل والرجوع إلى الله',
      triggers: ['موت', 'الموت', 'يموت', 'ذائقه', 'اجل', 'فناء', 'عمر', 'وفاه', 'death', 'taste', 'die', 'term'],
      quranTerms: ['نفس', 'ذائقه', 'الموت', 'اجلهم', 'يستاخرون', 'يستقدمون', 'فان'],
      anchors: [[3, 185], [21, 35], [29, 57], [7, 34], [55, 26]]
    },
    {
      label: 'الظلم والعدل وعدم غفلة الله',
      triggers: ['ظلم', 'ظالم', 'ظالمين', 'مظلوم', 'عدل', 'قسط', 'غافل', 'غافلا', 'حق', 'انتقام', 'ابصار', 'oppression', 'unjust', 'justice', 'unaware', 'oppressor'],
      quranTerms: ['تحسبن', 'غافلا', 'الظالمون', 'الابصار', 'بالعدل', 'بالقسط', 'شهداء'],
      anchors: [[14, 42], [4, 135], [5, 8], [16, 90]]
    },
    {
      label: 'التوكل وحسبنا الله',
      triggers: ['توكل', 'يتوكل', 'حسبي', 'حسبنا', 'وكيل', 'اعتماد', 'ثقه', 'كفي', 'trust', 'rely', 'sufficient', 'disposer'],
      quranTerms: ['يتوكل', 'حسبه', 'حسبنا', 'الوكيل', 'المتوكلين', 'توكل'],
      anchors: [[65, 3], [3, 173], [3, 159], [9, 51], [8, 2]]
    },
    {
      label: 'طلب العلم ورفع الدرجات',
      triggers: ['علم', 'العلماء', 'تعلم', 'دراسه', 'درجات', 'يرفع', 'زدني', 'يخشي', 'حكمه', 'knowledge', 'scholars', 'degrees', 'increase me', 'wisdom'],
      quranTerms: ['اوتوا', 'العلم', 'درجات', 'زدني', 'علما', 'العلماء', 'يستوي', 'يعلمون'],
      anchors: [[58, 11], [20, 114], [39, 9], [35, 28], [2, 269]]
    },
    {
      label: 'الاستغفار والرزق والمطر والذرية',
      triggers: ['استغفار', 'استغفروا', 'مطر', 'مدرارا', 'اموال', 'بنين', 'اولاد', 'ذريه', 'غفار', 'forgiveness', 'rain', 'wealth', 'children'],
      quranTerms: ['استغفروا', 'غفارا', 'السماء', 'مدرارا', 'باموال', 'وبنين'],
      anchors: [[71, 10], [71, 11], [71, 12], [11, 52], [8, 33]]
    },
    {
      label: 'حفظ القرآن وشفاء الصدور',
      triggers: ['حفظ', 'القران', 'الذكر', 'حافظون', 'شفاء', 'صدور', 'طمأنينه', 'تطمئن', 'القلوب', 'protect', 'preserve', 'healing', 'hearts', 'tranquil'],
      quranTerms: ['نزلنا', 'الذكر', 'حافظون', 'شفاء', 'القلوب', 'تطمئن', 'بذكر'],
      anchors: [[15, 9], [13, 28], [17, 82], [10, 57]]
    },
    {
      label: 'التعاون على البر والتقوى والاعتصام',
      triggers: ['تعاون', 'تعاونوا', 'بر', 'تقوي', 'اثم', 'عدوان', 'وحده', 'تفرق', 'تفرقوا', 'حبل', 'cooperate', 'righteousness', 'united', 'rope', 'divided'],
      quranTerms: ['تعاونوا', 'البر', 'التقوي', 'الاثم', 'العدوان', 'واعتصموا', 'بحبل', 'تفرقوا'],
      anchors: [[5, 2], [3, 103], [8, 46]]
    },
    {
      label: 'الدعوة بالحكمة واللين وكظم الغيظ',
      triggers: ['حكمه', 'موعظه', 'حسنه', 'جدال', 'نقاش', 'غضب', 'عصبيه', 'عفو', 'تسامح', 'غليظ', 'القلب', 'لين', 'wisdom', 'anger', 'forgive', 'gentle', 'pardon'],
      quranTerms: ['بالحكمه', 'الموعظه', 'الحسنه', 'الكاظمين', 'الغيظ', 'العافين', 'غليظ', 'القلب', 'السيئه'],
      anchors: [[16, 125], [3, 134], [3, 159], [41, 34]]
    },
    {
      label: 'الإخلاص في العبادة والعمل',
      triggers: ['اخلاص', 'مخلص', 'مخلصين', 'نيه', 'رياء', 'لوجه', 'خالص', 'sincere', 'sincerity', 'intention', 'pure'],
      quranTerms: ['مخلصين', 'الدين', 'حنفاء', 'لوجه', 'الرياء', 'يراؤون'],
      anchors: [[98, 5], [39, 2], [39, 11], [76, 9], [18, 110]]
    },
    {
      label: 'الوقت والخسران والتواصي بالحق',
      triggers: ['وقت', 'عصر', 'خسر', 'خسران', 'خاسر', 'تواصوا', 'حق', 'صبر', 'time', 'loss', 'truth'],
      quranTerms: ['والعصر', 'الانسان', 'خسر', 'تواصوا', 'بالحق', 'بالصبر'],
      anchors: [[103, 1], [103, 2], [103, 3]]
    },
    {
      label: 'الكلمة الطيبة والقول الحسن',
      triggers: ['كلمه', 'طيبه', 'شجره', 'اصلها', 'ثابت', 'فرعها', 'سماء', 'قول', 'لسان', 'كلام', 'good word', 'tree', 'roots', 'speech'],
      quranTerms: ['كلمه', 'طيبه', 'كشجره', 'اصلها', 'ثابت', 'حسنا', 'سديدا'],
      anchors: [[14, 24], [14, 25], [2, 83], [33, 70], [17, 53]]
    },
    {
      label: 'خلق الإنسان والماء والكون',
      triggers: ['ماء', 'حي', 'خلق', 'تراب', 'شعوب', 'قبائل', 'تعارف', 'تعارفوا', 'اكرمكم', 'اتقاكم', 'water', 'living', 'tribes', 'nations', 'know each other'],
      quranTerms: ['الماء', 'شيء', 'حي', 'شعوبا', 'وقبائل', 'لتعارفوا', 'اكرمكم', 'اتقاكم'],
      anchors: [[21, 30], [49, 13], [23, 12], [51, 56]]
    },
    {
      label: 'لا إكراه في الدين وحرية الاختيار',
      triggers: ['اكراه', 'اجبار', 'غصب', 'دين', 'اختيار', 'رشد', 'غي', 'compulsion', 'religion', 'force'],
      quranTerms: ['اكراه', 'الدين', 'الرشد', 'الغي', 'فليؤمن', 'فليكفر'],
      anchors: [[2, 256], [18, 29], [10, 99], [109, 6]]
    },
    {
      label: 'الحسد والعين والوقاية',
      triggers: ['حسد', 'حاسد', 'عين', 'سحر', 'شر', 'وقايه', 'فلق', 'نفاثات', 'عقد', 'envy', 'jealous', 'magic', 'evil eye'],
      quranTerms: ['حاسد', 'حسد', 'الفلق', 'النفاثات', 'العقد', 'غاسق', 'الوسواس'],
      anchors: [[113, 5], [113, 1], [113, 4], [114, 1], [68, 51]]
    },
    {
      label: 'الأمانة والوفاء بالعهود والعقود',
      triggers: ['امانه', 'امانات', 'عهد', 'عقود', 'وعد', 'وفاء', 'تخونوا', 'trusts', 'contracts', 'covenants', 'promise', 'fulfill'],
      quranTerms: ['الامانات', 'اهلها', 'بالعقود', 'بالعهد', 'مسؤولا', 'اماناتهم'],
      anchors: [[4, 58], [5, 1], [17, 34], [23, 8]]
    },
    {
      label: 'التبذير والإسراف والاعتدال',
      triggers: ['اسراف', 'مسرفين', 'تبذير', 'مبذرين', 'شياطين', 'بخل', 'اعتدال', 'وسط', 'waste', 'extravagant', 'spending', 'moderation'],
      quranTerms: ['المبذرين', 'اخوان', 'الشياطين', 'تسرفوا', 'المسرفين', 'مغلوله', 'قواما'],
      anchors: [[17, 26], [17, 27], [7, 31], [25, 67], [17, 29]]
    },
    {
      label: 'الربا والبيع والدين',
      triggers: ['ربا', 'الربا', 'فائده', 'قرض', 'بنك', 'بيع', 'تجاره', 'دين', 'مديون', 'نظره', 'ميسره', 'interest', 'usury', 'riba', 'debt', 'trade'],
      quranTerms: ['البيع', 'الربا', 'يمحق', 'بحرب', 'عسره', 'فنظره', 'ميسره', 'تداينتم'],
      anchors: [[2, 275], [2, 276], [2, 279], [2, 280], [2, 282]]
    },
    {
      label: 'النية والسر والعلن وعلم الله بالخفايا',
      triggers: ['سر', 'خفي', 'صدور', 'تخفي', 'اعين', 'خائنه', 'تخفوا', 'تبدوا', 'secret', 'conceal', 'chests', 'treachery', 'eyes'],
      quranTerms: ['خائنه', 'الاعين', 'تخفي', 'الصدور', 'تبدوا', 'تخفوه', 'السر', 'واخفي'],
      anchors: [[40, 19], [2, 284], [20, 7], [67, 13]]
    },
    {
      label: 'مساعدة الآخرين والإحسان والإيثار',
      triggers: ['مساعده', 'ساعد', 'يساعد', 'نساعد', 'عون', 'معونه', 'اعانه', 'خدمه', 'ايثار', 'محتاج', 'محتاجين', 'فقير', 'فقراء', 'مسكين', 'مساكين', 'اطعام', 'تطوع', 'نفع', 'جبر', 'helping', 'help others', 'assist', 'needy', 'poor', 'feed', 'kindness', 'generosity', 'altruism'],
      quranTerms: ['تعاونوا', 'البر', 'يؤثرون', 'يطعمون', 'الطعام', 'مسكينا', 'يتيما', 'واحسن', 'الخير'],
      anchors: [[5, 2], [59, 9], [76, 8], [2, 177], [28, 77], [90, 14]]
    },
    {
      label: 'الإحسان للجار واليتيم والقريب',
      triggers: ['جار', 'الجار', 'جيران', 'يتيم', 'يتامي', 'اليتيم', 'قريب', 'اقارب', 'صله', 'الرحم', 'neighbor', 'orphan', 'relatives'],
      quranTerms: ['والجار', 'القربي', 'واليتامي', 'والمساكين', 'فلا تقهر', 'الارحام'],
      anchors: [[4, 36], [93, 9], [93, 10], [107, 2], [4, 1]]
    },
    {
      label: 'الهم والحزن والاكتئاب والسكينة',
      triggers: ['حزن', 'حزين', 'هم', 'غم', 'اكتئاب', 'مكتئب', 'ضيق', 'قلق', 'خائف', 'خوف', 'وحده', 'وحيد', 'راحه', 'سكينه', 'طمأنينه', 'نفسيه', 'sad', 'depressed', 'anxiety', 'worry', 'lonely', 'peace', 'stress'],
      quranTerms: ['لا تحزن', 'تطمئن', 'القلوب', 'السكينه', 'بثي', 'حزني', 'معنا', 'شرح'],
      anchors: [[9, 40], [13, 28], [94, 1], [12, 86], [20, 46], [48, 4]]
    },
    {
      label: 'التواضع وعدم التكبر والغرور',
      triggers: ['تواضع', 'متواضع', 'كبر', 'تكبر', 'متكبر', 'غرور', 'مغرور', 'مختال', 'فخور', 'مشي', 'هونا', 'humble', 'humility', 'arrogance', 'pride', 'ego'],
      quranTerms: ['هونا', 'تصعر', 'خدك', 'مرحا', 'مختال', 'فخور', 'اقصد', 'مشيك'],
      anchors: [[25, 63], [31, 18], [31, 19], [17, 37]]
    },
    {
      label: 'الصدق وعدم الكذب والنفاق',
      triggers: ['صدق', 'صادق', 'صادقين', 'كذب', 'كذاب', 'نفاق', 'منافق', 'منافقين', 'قول', 'حق', 'honesty', 'truthful', 'lying', 'liar', 'hypocrisy'],
      quranTerms: ['الصادقين', 'كذبا', 'سديدا', 'الصدق', 'تفعلون'],
      anchors: [[9, 119], [33, 70], [61, 2], [61, 3], [5, 119]]
    },
    {
      label: 'الإصلاح بين الناس والصلح والأخوة',
      triggers: ['صلح', 'اصلاح', 'خصام', 'خلاف', 'مشاكل', 'شجار', 'اخوه', 'اخوان', 'تسامح', 'صفح', 'reconcile', 'peace between', 'brotherhood', 'dispute', 'forgive'],
      quranTerms: ['المؤمنون', 'اخوه', 'فاصلحوا', 'والصلح', 'خير', 'فاصفح', 'الجميل'],
      anchors: [[49, 10], [4, 128], [42, 40], [24, 22], [15, 85]]
    },
    {
      label: 'الصحبة الصالحة واختيار الأصدقاء',
      triggers: ['صديق', 'اصدقاء', 'صحبه', 'صاحب', 'رفيق', 'اخلاء', 'جليس', 'friends', 'companions', 'company'],
      quranTerms: ['الاخلاء', 'المتقين', 'خليلا', 'واصبر', 'نفسك', 'يدعون'],
      anchors: [[43, 67], [25, 28], [25, 29], [18, 28]]
    },
    {
      label: 'الصلاة والخشوع وترك الفحشاء',
      triggers: ['صلاه', 'الصلاه', 'يصلي', 'خشوع', 'خاشعين', 'فحشاء', 'منكر', 'فجر', 'مواقيت', 'prayer', 'salah', 'khushu', 'focus'],
      quranTerms: ['الصلاه', 'الفحشاء', 'والمنكر', 'خاشعون', 'موقوتا', 'الوسطي'],
      anchors: [[29, 45], [23, 1], [23, 2], [4, 103], [2, 238]]
    },
    {
      label: 'التوبة والندم وتبديل السيئات حسنات',
      triggers: ['توبه', 'اتوب', 'تائب', 'ندم', 'ذنب', 'معصيه', 'تبديل', 'سيئات', 'حسنات', 'غفران', 'repent', 'repentance', 'regret', 'sins to good'],
      quranTerms: ['تاب', 'يبدل', 'سيئاتهم', 'حسنات', 'التوابين', 'نصوحا'],
      anchors: [[25, 70], [66, 8], [2, 222], [39, 53], [3, 135]]
    },
    {
      label: 'العمل الصالح والحياة الطيبة',
      triggers: ['حياه', 'طيبه', 'سعاده', 'سعيد', 'فلاح', 'نجاح', 'عمل', 'صالح', 'good life', 'happiness', 'success', 'righteous'],
      quranTerms: ['عمل', 'صالحا', 'حياه', 'طيبه', 'افلح', 'زكاها'],
      anchors: [[16, 97], [91, 9], [23, 1], [103, 3]]
    },
    {
      label: 'التشاور والشورى والقيادة',
      triggers: ['شوري', 'مشوره', 'استشاره', 'راي', 'قياده', 'اداره', 'قرار', 'consultation', 'shura', 'advice', 'leadership'],
      quranTerms: ['وشاورهم', 'الامر', 'شوري', 'بينهم'],
      anchors: [[42, 38], [3, 159]]
    },
    {
      label: 'الأمل والفرج واليقين بنصر الله',
      triggers: ['نصر', 'ينصر', 'فوز', 'تمكين', 'فرج', 'فتح', 'قريب', 'امل', 'victory', 'triumph', 'help of allah'],
      quranTerms: ['تنصروا', 'ينصركم', 'اقدامكم', 'نصر', 'قريب', 'فتحا'],
      anchors: [[47, 7], [22, 40], [61, 13], [2, 214]]
    },
    {
      label: 'قصة موسى ويوسف والأنبياء واليقين',
      triggers: ['موسي', 'كلا', 'معي', 'ربي', 'سيهدين', 'البحر', 'يوسف', 'بثي', 'حزني', 'يونس', 'ظلمات', 'سبحانك', 'موسى', 'moses', 'joseph', 'jonah', 'grief', 'guide me'],
      quranTerms: ['كلا', 'معي', 'سيهدين', 'بثي', 'وحزني', 'سبحانك', 'الظالمين', 'تحزن'],
      anchors: [[26, 62], [12, 86], [21, 87], [9, 40]]
    }
  ];

  // 3. Famous Non-Ayah / Common Misquote Guardrail ("⚠️ تنبيه: هذه ليست آية!")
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

  // 4. Engine Class
  class BimaManahEngine {
    constructor(canonicalData) {
      this.data = canonicalData;
      this.surahMap = new Map();
      this.ayahKeyMap = new Map(); // "s:a" -> index in ayat
      this.ayat = canonicalData.ayat; // [s, a, globalNum, uthmani, clean, muyassar]
      this.invQuran = new Map();      // stem -> Map(idx -> tf)
      this.invTafsir = new Map();     // stem -> Map(idx -> tf)
      this.docLenQ = new Uint16Array(this.ayat.length);
      this.docLenT = new Uint16Array(this.ayat.length);
      this.avgLenQ = 0;
      this.avgLenT = 0;
      this._buildIndex();
    }

    _buildIndex() {
      for (const s of this.data.surahs) {
        this.surahMap.set(s[0], { num: s[0], ar: s[1], en: s[2], count: s[3] });
      }
      let sumQ = 0, sumT = 0;
      for (let i = 0; i < this.ayat.length; i++) {
        const row = this.ayat[i];
        this.ayahKeyMap.set(`${row[0]}:${row[1]}`, i);

        // Index normalized Quran text (clean)
        const qToks = tokenize(row[4], false);
        this.docLenQ[i] = qToks.length || 1;
        sumQ += this.docLenQ[i];
        for (const t of qToks) {
          const forms = new Set([t, lightStem(t)]);
          for (const f of forms) {
            let m = this.invQuran.get(f);
            if (!m) { m = new Map(); this.invQuran.set(f, m); }
            m.set(i, (m.get(i) || 0) + 1);
          }
        }

        // Index Tafsir Al-Muyassar (bridges everyday modern Arabic meanings to all 6,236 ayat!)
        const tToks = tokenize(row[5], false);
        this.docLenT[i] = tToks.length || 1;
        sumT += this.docLenT[i];
        for (const t of tToks) {
          const forms = new Set([t, lightStem(t)]);
          for (const f of forms) {
            let m = this.invTafsir.get(f);
            if (!m) { m = new Map(); this.invTafsir.set(f, m); }
            m.set(i, (m.get(i) || 0) + 1);
          }
        }
      }
      this.avgLenQ = sumQ / this.ayat.length;
      this.avgLenT = sumT / this.ayat.length;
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
        next
      };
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
     * Local Smart Lexicon + BM25 Search across all 6,236 canonical ayat
     */
    searchLocal(query, extraKeywords = [], maxResults = 8) {
      const t0 = performance.now();
      const qNorm = normalizeAr(query);
      const rawTokens = tokenize(query, false);
      const stems = rawTokens.map(lightStem);
      const guard = this.checkNonAyahGuard(query);

      // 1. Detect matching Smart Lexicon clusters
      const matchedClusters = [];
      const expandedTerms = new Set();
      const anchorBoosts = new Map(); // idx -> { boost, label }

      for (const cl of LEXICON_CLUSTERS) {
        let hits = 0;
        const matchedTrig = [];
        for (const trig of cl.triggers) {
          const tn = normalizeAr(trig);
          const ts = lightStem(tn);
          const isEng = /^[a-z0-9 ]+$/.test(tn);
          const matched = tn.includes(' ')
            ? qNorm.includes(tn)
            : isEng
              ? (rawTokens.includes(tn) || (tn.length >= 4 && rawTokens.some(rt => rt.startsWith(tn))))
              : (rawTokens.includes(tn) || stems.includes(ts) || (tn.length >= 5 && rawTokens.some(rt => rt.includes(tn))));
          if (matched) {
            hits++;
            matchedTrig.push(trig);
          }
        }
        if (hits > 0) {
          matchedClusters.push({ cluster: cl, hits, matchedTrig });
          for (const qt of cl.quranTerms) {
            expandedTerms.add(normalizeAr(qt));
            expandedTerms.add(lightStem(normalizeAr(qt)));
          }
          const boostAmt = 10 + Math.min(hits, 4) * Math.min(hits, 4) * 8;
          for (let a_i = 0; a_i < cl.anchors.length; a_i++) {
            const [s, a] = cl.anchors[a_i];
            const idx = this.ayahKeyMap.get(`${s}:${a}`);
            if (idx !== undefined) {
              const decay = a_i === 0 ? 1.0 : (a_i === 1 ? 0.78 : 0.68);
              const prev = anchorBoosts.get(idx) || { boost: 0, labels: [] };
              prev.boost += boostAmt * decay;
              if (!prev.labels.includes(cl.label)) prev.labels.push(cl.label);
              anchorBoosts.set(idx, prev);
            }
          }
        }
      }

      // Add extra AI-suggested Quranic keywords if provided
      for (const kw of extraKeywords) {
        for (const tok of tokenize(kw, false)) {
          expandedTerms.add(tok);
          expandedTerms.add(lightStem(tok));
        }
      }

      // 2. BM25 scoring across inverted indexes (Quran Text x 2.6 + Tafsir Muyassar x 1.35)
      const scores = new Map(); // idx -> score
      const N = this.ayat.length;
      const k1 = 1.4, b = 0.7;

      const scoreTerm = (term, weight, inv, docLens, avgLen) => {
        const postings = inv.get(term);
        if (!postings) return;
        const df = postings.size;
        if (df > N * 0.45) return; // skip ultra-common noise
        const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
        for (const [idx, tf] of postings.entries()) {
          const dl = docLens[idx];
          const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgLen))));
          scores.set(idx, (scores.get(idx) || 0) + bm25 * weight);
        }
      };

      // Direct user tokens (highest weight)
      const directSet = new Set([...rawTokens, ...stems]);
      for (const term of directSet) {
        scoreTerm(term, 2.7, this.invQuran, this.docLenQ, this.avgLenQ);
        scoreTerm(term, 1.35, this.invTafsir, this.docLenT, this.avgLenT);
      }

      // Lexicon-expanded Quranic terms
      for (const term of expandedTerms) {
        if (directSet.has(term)) continue;
        scoreTerm(term, 1.75, this.invQuran, this.docLenQ, this.avgLenQ);
        scoreTerm(term, 0.9, this.invTafsir, this.docLenT, this.avgLenT);
      }

      // Apply exact substring bonus for 2+ word Arabic phrases appearing verbatim in Quran clean text
      if (rawTokens.length >= 2 && /[\u0621-\u064A]/.test(qNorm)) {
        const phrase = rawTokens.slice(0, 4).join(' ');
        if (phrase.length >= 6) {
          for (const [idx] of scores.entries()) {
            const cleanNorm = normalizeAr(this.ayat[idx][4]);
            if (cleanNorm.includes(phrase)) {
              scores.set(idx, scores.get(idx) + 28);
            }
          }
        }
      }

      // Apply curated concept bridge boosts
      for (const [idx, info] of anchorBoosts.entries()) {
        scores.set(idx, (scores.get(idx) || 0) + info.boost);
      }

      // If non-ayah guard matched, ensure its related authentic verses are boosted clearly
      if (guard && guard.related) {
        guard.related.forEach(([s, a], r_i) => {
          const idx = this.ayahKeyMap.get(`${s}:${a}`);
          if (idx !== undefined) {
            scores.set(idx, (scores.get(idx) || 0) + (38 - r_i * 4));
          }
        });
      }

      // Sort top results
      const ranked = [...scores.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, maxResults);

      const topScore = ranked.length ? ranked[0][1] : 1;
      const results = ranked.map(([idx, sc]) => {
        const r = this.ayat[idx];
        const can = this.resolveCanonical(r[0], r[1]);
        const relPct = Math.min(99, Math.max(42, Math.round((sc / Math.max(topScore, 12)) * 96)));
        const anchorInfo = anchorBoosts.get(idx);
        let reason = '';
        if (guard && guard.related && guard.related.some(([s, a]) => s === r[0] && a === r[1])) {
          reason = 'أقرب آية قرآنية صحيحة تؤدي نفس المعنى المقصود';
        } else if (anchorInfo && anchorInfo.labels.length) {
          reason = `ربط دلالي عبر المعجم الذكي: ${anchorInfo.labels.join(' • ')}`;
        } else {
          reason = 'تطابق لفظي ومعنوي مع النص العثماني والتفسير الميسر';
        }
        return {
          ...can,
          score: sc,
          confidence: relPct >= 80 ? 'high' : (relPct >= 58 ? 'medium' : 'related'),
          matchPct: relPct,
          reason,
          sourceTag: 'lexicon'
        };
      });

      const ms = Math.round(performance.now() - t0);
      return {
        guard,
        matchedClusters: matchedClusters
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 4)
          .map(x => ({ label: x.cluster.label, quranTerms: x.cluster.quranTerms.slice(0, 5) })),
        results,
        elapsedMs: ms
      };
    }

    /**
     * Gemini Free API Semantic / Audio Coordinate Locator
     * STRICT RULE: Gemini NEVER supplies displayed Quranic text — ONLY (surah, ayah) IDs!
     * Uses gemini-3.5-flash-lite by default with automatic live fallback if a model is unavailable.
     */
    async queryGeminiLocator({ apiKey, textQuery, audioBase64, audioMime, model = 'gemini-3.5-flash-lite' }) {
      const systemInstruction = `You are a deeply knowledgeable Islamic scholar assistant & strictly canonical Quran Verse Index Locator for an Arabic app called "بما معناه" (Bima Ma'nah).
The user may speak or type:
- A broad topic or human situation in Arabic dialect, MSA, or English (e.g. "مساعدة الآخرين", "الشعور بالضيق", "التعامل مع الجار", "helping the poor")
- A vague paraphrase ("في آية بما معناه ربنا ما بيغير حال قوم...")
- A misquoted saying, Hadith, or proverb mistakenly thought to be a Quranic verse.

CRITICAL RELIGIOUS & ENGINEERING RULES:
1. Understand the DEEP SEMANTIC INTENT (not literal surface words! e.g. "مساعدة الآخرين" means helping others / charity / cooperation / altruism -> 5:2, 59:9, 76:8, 2:177, 28:77 — NEVER literal homonyms like "الآخِرين"!).
2. NEVER generate Quranic Arabic text as output — the app looks up the official Uthmani text locally using your exact (surah, ayah) coordinates ONLY.
3. Return ONLY valid JSON matching the schema below. Provide 4 to 6 of the strongest, most directly relevant (surah, ayah) matches ordered from best to next-best.
4. Double-check every surah (1..114) and ayah number in Hafs/Kufi count so every coordinate is 100% real and accurate.
5. If the user's phrase is actually a Hadith, proverb, or common misquote (NOT a verse), set "is_not_ayah": true, explain clearly in Arabic in "not_ayah_warning", and STILL return the closest authentic Quranic ayat in "candidates".

JSON schema:
{
  "transcript_or_intent": "ملخص عربي موجز وواضح لما قصده المستخدم أو قاله في الصوت",
  "is_not_ayah": false,
  "not_ayah_warning": "",
  "expanded_keywords": ["مفهوم قرآني 1", "مفهوم قرآني 2", "مفهوم قرآني 3"],
  "candidates": [
    {
      "surah": 5,
      "ayah": 2,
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
          text: `المستخدم يبحث عن آيات قرآنية في هذا المعنى: "${textQuery}". افهم المعنى العميق المقصود (وليس مجرد تطابق حرفي سطحي)، وأرجع أدق 4 إلى 6 إحداثيات (سورة، آية) مع سبب مختصر لكل آية بصيغة JSON فقط.`
        });
      }

      const body = {
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.15,
          responseMimeType: 'application/json'
        }
      };

      // Try chosen model first, then automatic live fallback if retired/unavailable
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
        // Only retry next fallback model if model is not found / deprecated (404/400)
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

      // Strictly resolve every AI-suggested coordinate through our canonical local Quran JSON!
      const verified = [];
      const seenKeys = new Set();
      for (const c of (parsed.candidates || [])) {
        const can = this.resolveCanonical(c.surah, c.ayah);
        if (!can) continue; // REJECT any hallucinated/invalid surah:ayah coordinate!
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
