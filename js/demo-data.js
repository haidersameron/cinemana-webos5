/*
 * Curated Demo / Offline Preview Catalog for Cinemana webOS 5
 * Matches the exact Cinemana API JSON schema (nb, en_title, ar_title, en_content,
 * ar_content, kind, year, stars, duration, translations, transcoddedFiles, seasons).
 * Used automatically when the app is previewed outside Iraq's Shabakaty/Earthlink network.
 */
(function (global) {
  'use strict';

  var SAMPLE_STREAMS = {
    sintel: [
      { resolution: '1080p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4' },
      { resolution: '720p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4' },
      { resolution: '480p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4' },
      { resolution: '360p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4' }
    ],
    tears: [
      { resolution: '1080p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4' },
      { resolution: '720p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4' },
      { resolution: '480p', container: 'mp4', videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4' }
    ]
  };

  var DEMO_VTT_AR = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:05.500',
    'مرحباً بك في سينمانا TV المصمم خصيصاً لشاشات LG webOS 5',
    '',
    '00:00:06.000 --> 00:00:11.500',
    'يمكنك التحكم بالجودة والترجمة وتخطي المقدمة مباشرة من الريموت',
    '',
    '00:00:12.000 --> 00:00:18.000',
    'استخدم الأسهم للتقديم والترجيع، ومفتاح OK لإظهار قائمة التحكم',
    '',
    '00:00:19.000 --> 00:00:26.000',
    'عند الاتصال بشبكة شبكتي يتم تشغيل مكتبة سينمانا الحقيقية تلقائياً'
  ].join('\n');

  var DEMO_VTT_EN = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:05.500',
    'Welcome to Cinemana TV built natively for LG webOS 5',
    '',
    '00:00:06.000 --> 00:00:11.500',
    'Switch video quality, subtitles, and skip intros using your TV remote',
    '',
    '00:00:12.000 --> 00:00:18.000',
    'Press Left/Right to seek 10 seconds, or OK to open playback controls',
    '',
    '00:00:19.000 --> 00:00:26.000',
    'On Shabakaty / Earthlink Iraq, live Cinemana streams load automatically'
  ].join('\n');

  var cachedDemoTranslations = null;
  function makeDemoTranslations() {
    if (!cachedDemoTranslations) {
      var Utils = global.CinemanaUtils;
      cachedDemoTranslations = [
        {
          name: 'العربية (Arabic)',
          type: 'ar',
          extention: 'vtt',
          file: Utils.textToBlobUrl(DEMO_VTT_AR, 'text/vtt;charset=utf-8')
        },
        {
          name: 'English',
          type: 'en',
          extention: 'vtt',
          file: Utils.textToBlobUrl(DEMO_VTT_EN, 'text/vtt;charset=utf-8')
        }
      ];
    }
    return cachedDemoTranslations.slice();
  }

  var ITEMS = [
    {
      nb: '900101',
      en_title: 'Beyond Twin Moons',
      ar_title: 'ما وراء القمرين',
      en_content: 'After losing contact with Earth, a lone deep-space surveyor marooned on an oceanic exoplanet uncovers an ancient tidal signal pulsing beneath the basalt cliffs — and a single window to return home before the eclipse.',
      ar_content: 'بعد انقطاع الاتصال بالأرض، يكتشف رائد فضاء عالق على كوكب محيطي بعيد إشارة قديمة تنبض تحت المنحدرات البازلتية، فتبدأ رحلته الأخيرة للعودة قبل حلول الكسوف الأعظم.',
      year: '2025',
      stars: '8.7',
      kind: '1',
      rootSeries: '0',
      episodeNummer: '0',
      duration: 7860,
      m_age: 'PG-13',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '1', en_title: 'Sci-Fi', ar_title: 'خيال علمي' },
        { id: '2', en_title: 'Adventure', ar_title: 'مغامرة' },
        { id: '3', en_title: 'Drama', ar_title: 'دراما' }
      ],
      directorsInfo: [{ name: 'Tariq Al-Mansoor' }],
      actorsInfo: [{ name: 'Kareem Al-Saffar' }, { name: 'Elena Vance' }, { name: 'Sami Haddad' }, { name: 'Noor Al-Khaled' }],
      streamKey: 'tears',
      skipping: [{ start: 4, end: 18 }]
    },
    {
      nb: '900102',
      en_title: 'Rain Over Al-Rasheed',
      ar_title: 'مطر فوق الرشيد',
      en_content: 'In a rain-drenched nocturnal metropolis, a retired investigator is drawn back into a decades-old archive disappearance where every cobblestone street hides a witness who refuses to speak.',
      ar_content: 'في ليلة ماطرة بأزقة المدينة القديمة، يعود محقق متقاعد لكشف لغز اختفاء أرشيف نادر، حيث يخبئ كل شارع شاهداً صامتاً وأسراراً تمتد لثلاثة عقود.',
      year: '2025',
      stars: '8.9',
      kind: '2',
      rootSeries: '900102',
      season: '1',
      episodeNummer: '1',
      duration: 3120,
      m_age: 'TV-MA',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '4', en_title: 'Crime', ar_title: 'جريمة' },
        { id: '5', en_title: 'Mystery', ar_title: 'غموض' },
        { id: '6', en_title: 'Thriller', ar_title: 'إثارة' }
      ],
      directorsInfo: [{ name: 'Haidar Al-Bayati' }],
      actorsInfo: [{ name: 'Zaid Al-Rubaye' }, { name: 'Laila Al-Azzawi' }, { name: 'Omar Al-Khatib' }],
      streamKey: 'sintel',
      skipping: [{ start: 3, end: 15 }],
      seasonsCount: 2
    },
    {
      nb: '900103',
      en_title: 'Citadel of the Crimson Sun',
      ar_title: 'قلعة الشمس القرمزية',
      en_content: 'Across an endless sea of amber dunes, a wandering mapmaker holds the last key to a forgotten sandstone fortress whose subterranean springs can save seven oasis kingdoms.',
      ar_content: 'عبر بحر لا ينتهي من الكثبان الذهبية، يحمل رسّام خرائط متجول المفتاح الأخير لقلعة رملية منسية تختزن ينابيع قادرة على إنقاذ سبع ممالك.',
      year: '2024',
      stars: '8.4',
      kind: '1',
      rootSeries: '0',
      episodeNummer: '0',
      duration: 8420,
      m_age: 'PG-13',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '2', en_title: 'Adventure', ar_title: 'مغامرة' },
        { id: '7', en_title: 'Action', ar_title: 'أكشن' },
        { id: '8', en_title: 'Historical', ar_title: 'تاريخي' }
      ],
      directorsInfo: [{ name: 'Mustafa Al-Jubouri' }],
      actorsInfo: [{ name: 'Yousif Nabil' }, { name: 'Dalia Samir' }, { name: 'Rami Kanaan' }],
      streamKey: 'tears',
      skipping: [{ start: 5, end: 20 }]
    },
    {
      nb: '900104',
      en_title: 'Lanterns Above the Clouds',
      ar_title: 'فوانيس فوق السحاب',
      en_content: 'A young skyship navigator sets sail beyond the twilight cloud sea to chart the floating lantern archipelago and recover his sister’s missing wind-compass.',
      ar_content: 'يبحر ملاح شاب بسفينته الهوائية عبر بحر الغيوم نحو جزر الفوانيس الطافية بحثاً عن بوصلة الرياح المفقودة وكشف أسرار السماء.',
      year: '2025',
      stars: '9.1',
      kind: '2',
      rootSeries: '900104',
      season: '1',
      episodeNummer: '1',
      duration: 1480,
      m_age: 'TV-PG',
      isAnime: true,
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '57', en_title: 'Anime', ar_title: 'أنمي' },
        { id: '2', en_title: 'Adventure', ar_title: 'مغامرة' },
        { id: '9', en_title: 'Fantasy', ar_title: 'فانتازيا' }
      ],
      directorsInfo: [{ name: 'Kenji Takahashi' }],
      actorsInfo: [{ name: 'Haruto Sato' }, { name: 'Aoi Nakamura' }, { name: 'Ren Kobayashi' }],
      streamKey: 'sintel',
      skipping: [{ start: 2, end: 14 }],
      seasonsCount: 2
    },
    {
      nb: '900105',
      en_title: 'Blackwater Platform',
      ar_title: 'منصة المياه السوداء',
      en_content: 'During a category-five midnight storm, an elite maritime rescue diver infiltrates a rogue offshore rig to recover an encrypted black box before the rig sinks.',
      ar_content: 'في قلب عاصفة بحرية عاتية منتصف الليل، يتسلل غواص إنقاذ محترف إلى منصة بحرية معزولة لاستعادة صندوق أسود مشفر قبل غرقها.',
      year: '2025',
      stars: '8.1',
      kind: '1',
      rootSeries: '0',
      episodeNummer: '0',
      duration: 6960,
      m_age: 'R',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '7', en_title: 'Action', ar_title: 'أكشن' },
        { id: '6', en_title: 'Thriller', ar_title: 'إثارة' }
      ],
      directorsInfo: [{ name: 'Marcus Lindholm' }],
      actorsInfo: [{ name: 'Liam Mercer' }, { name: 'Nadia Farah' }, { name: 'Victor Cole' }],
      streamKey: 'tears',
      skipping: [{ start: 4, end: 16 }]
    },
    {
      nb: '900106',
      en_title: 'Aurora Point',
      ar_title: 'نقطة الشفق',
      en_content: 'When a remote Arctic weather station records an impossible broadcast from 1984, a glaciologist stationed on a frozen fjord begins piecing together an eerie winter conspiracy.',
      ar_content: 'عندما تلتقط محطة رصد قطبية معزولة بثاً غامضاً يعود لعام 1984، تبدأ عالمة جليد في كشف خيوط لغز شتوي غريب فوق المضيق المتجمد.',
      year: '2024',
      stars: '8.6',
      kind: '2',
      rootSeries: '900106',
      season: '1',
      episodeNummer: '1',
      duration: 3420,
      m_age: 'TV-14',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '5', en_title: 'Mystery', ar_title: 'غموض' },
        { id: '3', en_title: 'Drama', ar_title: 'دراما' }
      ],
      directorsInfo: [{ name: 'Soren Berg' }],
      actorsInfo: [{ name: 'Freja Holm' }, { name: 'Henrik Solberg' }, { name: 'Maya Lind' }],
      streamKey: 'sintel',
      skipping: [{ start: 3, end: 15 }],
      seasonsCount: 1
    },
    {
      nb: '900107',
      en_title: 'Redline Midnight',
      ar_title: 'خط النار: منتصف الليل',
      en_content: 'An underdog endurance-racing engineer rebuilds a banned prototype chassis for one final 24-hour night run through torrential rain and relentless rivals.',
      ar_content: 'يعيد مهندس سباقات طموح بناء سيارة اختبارية محظورة لخوض سباق التحمل الأخير لمدة 24 ساعة تحت أمطار غزيرة ومنافسة شرسة.',
      year: '2025',
      stars: '8.3',
      kind: '1',
      rootSeries: '0',
      episodeNummer: '0',
      duration: 7380,
      m_age: 'PG-13',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '7', en_title: 'Action', ar_title: 'أكشن' },
        { id: '10', en_title: 'Sport', ar_title: 'رياضة' }
      ],
      directorsInfo: [{ name: 'Marco Bellini' }],
      actorsInfo: [{ name: 'Luca Moretti' }, { name: 'Claire Bennett' }, { name: 'Adam Rashid' }],
      streamKey: 'tears',
      skipping: [{ start: 4, end: 17 }]
    },
    {
      nb: '900108',
      en_title: 'House of the Astrolabe',
      ar_title: 'بيت الإسطرلاب',
      en_content: 'Inside the grand astronomical dome of golden-age Baghdad, a brilliant young mathematician races against palace intrigue to decode a celestial manuscript that maps an uncharted continent.',
      ar_content: 'في قلب قبة الفلك ببغداد الذهبية، يتسابق عالم رياضيات شاب مع دسائس القصر لفك شيفرة مخطوطة فلكية ترسم طريقاً نحو قارة مجهولة.',
      year: '2025',
      stars: '9.0',
      kind: '2',
      rootSeries: '900108',
      season: '1',
      episodeNummer: '1',
      duration: 3300,
      m_age: 'TV-PG',
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '8', en_title: 'Historical', ar_title: 'تاريخي' },
        { id: '5', en_title: 'Mystery', ar_title: 'غموض' },
        { id: '3', en_title: 'Drama', ar_title: 'دراما' }
      ],
      directorsInfo: [{ name: 'Salman Al-Karkhi' }],
      actorsInfo: [{ name: 'Ahmed Al-Qaisi' }, { name: 'Mariam Al-Nouri' }, { name: 'Firas Al-Tai' }],
      streamKey: 'sintel',
      skipping: [{ start: 3, end: 16 }],
      seasonsCount: 2
    },
    {
      nb: '900109',
      en_title: 'Skyship Chronicles: The Movie',
      ar_title: 'حكايات سفينة السماء: الفيلم',
      en_content: 'A feature-length anime spectacle chronicling the maiden voyage of the Azure Wind across the storm belt to unite the seven floating sky citadels.',
      ar_content: 'فيلم أنمي ملحمي يروي الرحلة الأولى للسفينة الهوائية عبر حزام العواصف لتوحيد القلاع السماوية السبع.',
      year: '2024',
      stars: '8.8',
      kind: '1',
      rootSeries: '0',
      episodeNummer: '0',
      duration: 6480,
      m_age: 'PG',
      isAnime: true,
      imgObjUrl: 'assets/posters/placeholder.svg',
      imgMediumThumbObjUrl: 'assets/posters/placeholder.svg',
      imgThumbObjUrl: 'assets/posters/placeholder.svg',
      backdropUrl: 'assets/posters/placeholder.svg',
      categories: [
        { id: '57', en_title: 'Anime', ar_title: 'أنمي' },
        { id: '9', en_title: 'Fantasy', ar_title: 'فانتازيا' }
      ],
      directorsInfo: [{ name: 'Kenji Takahashi' }],
      actorsInfo: [{ name: 'Haruto Sato' }, { name: 'Yuki Mori' }],
      streamKey: 'sintel',
      skipping: [{ start: 2, end: 14 }]
    }
  ];

  var CATEGORIES = [
    { id: '7', en_title: 'Action', ar_title: 'أكشن' },
    { id: '3', en_title: 'Drama', ar_title: 'دراما' },
    { id: '1', en_title: 'Sci-Fi', ar_title: 'خيال علمي' },
    { id: '5', en_title: 'Mystery', ar_title: 'غموض' },
    { id: '6', en_title: 'Thriller', ar_title: 'إثارة' },
    { id: '2', en_title: 'Adventure', ar_title: 'مغامرة' },
    { id: '8', en_title: 'Historical', ar_title: 'تاريخي' },
    { id: '57', en_title: 'Anime', ar_title: 'أنمي' }
  ];

  function buildEpisodesForSeries(seriesItem) {
    var seasons = seriesItem.seasonsCount || 1;
    var list = [];
    for (var s = 1; s <= seasons; s++) {
      var epCount = s === 1 ? 6 : 4;
      for (var e = 1; e <= epCount; e++) {
        var epId = String(seriesItem.nb) + '0' + s + '0' + e;
        list.push({
          nb: epId,
          rootSeries: String(seriesItem.nb),
          kind: '2',
          season: String(s),
          episodeNummer: String(e),
          en_title: seriesItem.en_title + ' — S' + s + ' E' + e,
          ar_title: seriesItem.ar_title + ' — الحلقة ' + e,
          en_content: 'Season ' + s + ', Episode ' + e + '. ' + seriesItem.en_content,
          ar_content: 'الموسم ' + s + '، الحلقة ' + e + '. ' + seriesItem.ar_content,
          year: seriesItem.year,
          stars: seriesItem.stars,
          duration: seriesItem.duration || 2880,
          m_age: seriesItem.m_age,
          imgObjUrl: seriesItem.imgObjUrl,
          imgMediumThumbObjUrl: seriesItem.imgMediumThumbObjUrl,
          imgThumbObjUrl: seriesItem.imgThumbObjUrl,
          backdropUrl: seriesItem.backdropUrl,
          categories: seriesItem.categories,
          directorsInfo: seriesItem.directorsInfo,
          actorsInfo: seriesItem.actorsInfo,
          streamKey: seriesItem.streamKey,
          skipping: seriesItem.skipping
        });
      }
    }
    return list;
  }

  function findById(id) {
    var sid = String(id);
    for (var i = 0; i < ITEMS.length; i++) {
      if (String(ITEMS[i].nb) === sid) return ITEMS[i];
      if (ITEMS[i].kind === '2') {
        var eps = buildEpisodesForSeries(ITEMS[i]);
        for (var j = 0; j < eps.length; j++) {
          if (String(eps[j].nb) === sid) return eps[j];
        }
      }
    }
    return ITEMS[0];
  }

  var DemoData = {
    getBanners: function () {
      return [ITEMS[0], ITEMS[1], ITEMS[2], ITEMS[3]];
    },

    getHomeGroups: function (lang) {
      var isAr = lang === 'ar';
      return [
        {
          id: 'newly',
          groupsID: 'newly',
          hasPagination: 1,
          title: isAr ? 'أحدث الإضافات على سينمانا' : 'New Releases on Cinemana',
          content: [ITEMS[0], ITEMS[1], ITEMS[3], ITEMS[4], ITEMS[6], ITEMS[7]]
        },
        {
          id: 'popular_movies',
          groupsID: 'popular_movies',
          hasPagination: 1,
          title: isAr ? 'أشهر الأفلام هذا الشهر' : 'Popular Movies This Month',
          content: [ITEMS[2], ITEMS[4], ITEMS[6], ITEMS[0], ITEMS[8]]
        },
        {
          id: 'trending_series',
          groupsID: 'trending_series',
          hasPagination: 1,
          title: isAr ? 'مسلسلات مختارة بدقة عالية' : 'Trending HD Series',
          content: [ITEMS[1], ITEMS[7], ITEMS[5], ITEMS[3]]
        },
        {
          id: 'anime_picks',
          groupsID: 'anime_picks',
          hasPagination: 1,
          title: isAr ? 'عالم الأنمي' : 'Anime Spotlight',
          content: [ITEMS[3], ITEMS[8], ITEMS[0], ITEMS[2]]
        }
      ];
    },

    getMovies: function (categoryId) {
      var res = [];
      for (var i = 0; i < ITEMS.length; i++) {
        if (ITEMS[i].kind === '1') {
          if (!categoryId || categoryId === 'all' || hasCategory(ITEMS[i], categoryId)) {
            res.push(ITEMS[i]);
          }
        }
      }
      return res;
    },

    getSeries: function (categoryId) {
      var res = [];
      for (var i = 0; i < ITEMS.length; i++) {
        if (ITEMS[i].kind === '2') {
          if (!categoryId || categoryId === 'all' || hasCategory(ITEMS[i], categoryId)) {
            res.push(ITEMS[i]);
          }
        }
      }
      return res;
    },

    getAnime: function () {
      var res = [];
      for (var i = 0; i < ITEMS.length; i++) {
        if (ITEMS[i].isAnime || hasCategory(ITEMS[i], '57')) {
          res.push(ITEMS[i]);
        }
      }
      return res;
    },

    getPopular: function (period) {
      var copy = ITEMS.slice();
      if (period === 'D') copy.reverse();
      else if (period === 'W') copy.sort(function (a, b) { return parseFloat(b.stars) - parseFloat(a.stars); });
      return copy;
    },

    getNewReleases: function () {
      return ITEMS.slice();
    },

    getCategories: function () {
      return CATEGORIES.slice();
    },

    getGroupVideos: function (groupId, page) {
      var p = Number(page || 0);
      if (p > 0) return [];
      var gid = String(groupId || '');
      if (gid === 'popular_movies') return this.getMovies('all');
      if (gid === 'trending_series') return this.getSeries('all');
      if (gid === 'anime_picks') return this.getAnime().concat(this.getMovies('all').slice(0, 3));
      return ITEMS.slice();
    },

    search: function (keyword) {
      var Utils = global.CinemanaUtils;
      var q = String(keyword || '').trim();
      if (!q) return ITEMS.slice(0, 8);
      var qNorm = Utils && Utils.normalizeSearchText ? Utils.normalizeSearchText(q) : q.toLowerCase();
      var scored = [];
      for (var i = 0; i < ITEMS.length; i++) {
        var it = ITEMS[i];
        var sc = Utils && Utils.fuzzyScoreItem ? Utils.fuzzyScoreItem(it, q) : 0;
        if (sc <= 0) {
          var hay = Utils && Utils.normalizeSearchText
            ? Utils.normalizeSearchText(it.en_title + ' ' + it.ar_title + ' ' + it.en_content + ' ' + it.ar_content + ' ' + it.year)
            : (it.en_title + ' ' + it.ar_title + ' ' + it.en_content + ' ' + it.ar_content + ' ' + it.year).toLowerCase();
          if (hay.indexOf(qNorm) !== -1) sc = 40;
        }
        if (sc > 0) scored.push({ item: it, score: sc });
      }
      scored.sort(function (a, b) { return b.score - a.score; });
      return scored.map(function (x) { return x.item; });
    },

    getVideoInfo: function (id) {
      var base = findById(id);
      var copy = {};
      for (var k in base) {
        if (base.hasOwnProperty(k)) copy[k] = base[k];
      }
      copy.translations = makeDemoTranslations();
      return copy;
    },

    getVideoFiles: function (id) {
      var base = findById(id);
      var key = base.streamKey || 'sintel';
      return (SAMPLE_STREAMS[key] || SAMPLE_STREAMS.sintel).slice();
    },

    getSeasonsVideos: function (rootId) {
      var seriesItem = findById(rootId);
      if (seriesItem.rootSeries && seriesItem.rootSeries !== '0' && seriesItem.rootSeries !== seriesItem.nb) {
        seriesItem = findById(seriesItem.rootSeries);
      }
      if (seriesItem.kind !== '2') return [];
      return buildEpisodesForSeries(seriesItem);
    },

    getRelated: function (id) {
      var sid = String(id);
      var out = [];
      for (var i = 0; i < ITEMS.length; i++) {
        if (String(ITEMS[i].nb) !== sid) out.push(ITEMS[i]);
      }
      return out.slice(0, 6);
    },

    getSkipping: function (id) {
      var base = findById(id);
      return base.skipping || [{ start: 3, end: 15 }];
    }
  };

  function hasCategory(item, catId) {
    if (!item.categories) return false;
    for (var i = 0; i < item.categories.length; i++) {
      if (String(item.categories[i].id) === String(catId)) return true;
    }
    return false;
  }

  global.CinemanaDemoData = DemoData;
})(window);
