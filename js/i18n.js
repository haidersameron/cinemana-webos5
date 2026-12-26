/*
 * Bilingual Arabic (ar) & English (en) Localization
 * Mirrors official Cinemana CTV (ar.js / en.js) terminology + Subtitle Sync & Filter/Sort labels
 */
(function (global) {
  'use strict';

  var TRANSLATIONS = {
    ar: {
      appName: 'سينمانا',
      nav: {
        home: 'الصفحة الرئيسية',
        search: 'بحث',
        continueWatching: 'تابع المشاهدة',
        watchlist: 'قائمتي',
        favorites: 'المفضلة',
        history: 'المشاهدات السابقة',
        movies: 'الأفلام',
        series: 'المسلسلات',
        anime: 'الأنمي',
        popular: 'الأكثر مشاهدة',
        settings: 'الإعدادات'
      },
      sections: {
        featured: 'مختارات سينمانا',
        continueWatching: 'تابع المشاهدة',
        recommended: 'قد ترغب ايضاً بمشاهدة'
      },
      actions: {
        playMovie: 'شاهد الفلم',
        playEpisode: 'شاهد الحلقة',
        resumeWatch: 'استئناف المشاهدة',
        addWatchlist: '+ أضف إلى قائمتي',
        removeWatchlist: '✓ إزالة من قائمتي',
        addFavorite: '♡ اضافة الى المفضلة',
        removeFavorite: '♥ إزالة من المفضلة',
        more: 'المزيد',
        back: 'رجوع',
        home: 'الصفحة الرئيسية',
        filter: 'تصفية',
        sort: 'فرز',
        applyFilter: 'تطبيق التصفية',
        clearAll: 'مسح الكل',
        skipIntro: 'تخطي المقدمة',
        allCategories: 'الكل',
        testConnection: 'اختبار الاتصال المباشر',
        playNow: 'تشغيل الآن',
        cancel: 'إلغاء',
        showAll: 'إظهار الكل',
        loadMore: 'تحميل المزيد',
        clearCache: 'مسح الكاش',
        refreshAll: 'تحديث الكل',
        retry: 'إعادة المحاولة',
        switchServer: 'تبديل الخادم',
        demoPreview: 'وضع المعاينة التجريبي'
      },
      filter: {
        genres: 'الأنواع',
        rating: 'التقييم',
        allRatings: 'الكل',
        sortNew: 'الملفات الحديثة',
        sortOld: 'الملفات القديمة',
        sortYearNew: 'سنة الإصدار الأحدث',
        sortYearOld: 'سنة الإصدار الأقدم',
        sortRating: 'تصنيف IMDb الأعلى',
        sortAlpha: 'ترتيب أبجدي'
      },
      meta: {
        movie: 'فيلم',
        series: 'مسلسل',
        episode: 'الحلقة',
        season: 'الموسم',
        director: 'المخرج:',
        cast: 'الطاقم:',
        day: 'اليوم',
        week: 'هذا الأسبوع',
        month: 'هذا الشهر'
      },
      search: {
        placeholder: 'بحث عن فلم او مسلسلة',
        all: 'الكل',
        movies: 'الأفلام',
        series: 'المسلسلات',
        resultsFor: 'نتائج البحث عن',
        popularSuggestions: 'قد ترغب ايضاً بمشاهدة',
        noResults: 'لم يتم العثور على نتائج',
        recentSearches: 'عمليات البحث الأخيرة',
        fuzzyHint: 'عرض نتائج مقاربة لـ',
        searching: 'جاري البحث...'
      },
      player: {
        quality: 'الجودة',
        qualityTitle: 'جودة الفيديو',
        subtitles: 'الترجمة',
        selectSubtitle: 'اختيار الترجمة',
        subtitleAppearance: 'مظهر الترجمة',
        episodes: 'الحلقات',
        off: 'إيقاف',
        textSize: 'حجم الخط',
        subStyle: 'خلفية الترجمة',
        styleBox: 'خلفية داكنة',
        styleOutline: 'شفاف مع حدود',
        bgDark: 'داكنة',
        bgTransparent: 'شفافة',
        subColor: 'لون النص',
        colorWhite: 'أبيض',
        colorYellow: 'أصفر',
        colorCyan: 'سماوي',
        colorGreen: 'أخضر',
        colorCream: 'كريمي',
        subSync: 'تزامن الترجمة',
        buffering: 'جاري التحميل...',
        errorPlayback: 'تعذر تشغيل هذا الملف، جرب جودة أخرى',
        upNextIn: 'الحلقة التالية خلال',
        seconds: 'ثانية'
      },
      settings: {
        title: 'الإعدادات',
        language: 'لغة الواجهة',
        languageDesc: 'التبديل الفوري بين العربية (RTL) والإنجليزية (LTR)',
        connectionMode: 'مصدر البيانات',
        connectionDesc: 'يتصل بسيرفر سينمانا مباشرة عبر شبكة شبكتي/إيرثلنك',
        modeAuto: 'تلقائي (مباشر + معاينة)',
        modeLive: 'سيرفر سينمانا المباشر فقط',
        modeDemo: 'وضع المعاينة التجريبي',
        apiServer: 'خادم سينمانا API',
        apiServerDesc: 'اختر النطاق الفعّال على شبكتك (يبدّل تلقائياً عند التعطل)',
        quality: 'الجودة الافتراضية',
        qualityDesc: 'الدقة المفضلة عند بدء تشغيل الفيديو',
        subtitleLang: 'لغة الترجمة الافتراضية',
        subtitleSize: 'حجم خط الترجمة',
        subtitleStyle: 'نمط خلفية الترجمة',
        subtitleColor: 'لون خط الترجمة',
        parentalLevel: 'الرقابة العائلية',
        parentalDesc: 'المستوى 0 يعرض كافة المحتويات بدون تصفية',
        clearCache: 'الكاش المؤقت',
        clearCacheDesc: 'تفريغ القوائم المخزنة مؤقتاً فقط دون حذف المفضلة أو تقدم المشاهدة',
        clearData: 'بيانات المشاهدة المحلية',
        clearDataDesc: 'حذف قائمتي والمفضلة وسجل المتابعة المخزنة محلياً',
        statusLive: 'متصل بسيرفر سينمانا المباشر',
        statusCached: 'وضع الكاش المحلي (جاري التحقق من الخادم)',
        statusOffline: 'غير متصل بسيرفر سينمانا (تأكد من شبكة شبكتي)',
        statusDemo: 'وضع المعاينة التجريبي (خارج شبكة شبكتي)'
      },
      empty: {
        continueWatching: 'لا توجد أعمال قيد المتابعة حالياً',
        watchlist: 'املأها بالنقر فوق "+ أضف إلى قائمتي" في صفحة التفاصيل',
        favorites: 'لم تقم بإضافة أي عمل إلى المفضلة بعد',
        history: 'سجل المشاهدات السابقة فارغ',
        generic: 'لم يتم العثور على نتائج',
        offlineTitle: 'تعذر الاتصال بسيرفر سينمانا',
        offlineDesc: 'تأكد من اتصالك بشبكة شبكتي أو إيرثلنك ثم اضغط إعادة المحاولة، أو جرّب تبديل الخادم.'
      },
      hints: {
        exitConfirm: 'اضغط رجوع مرة أخرى للخروج من سينمانا'
      },
      toasts: {
        addedWatchlist: 'تمت الإضافة إلى قائمتي',
        removedWatchlist: 'تمت الإزالة من قائمتي',
        addedFavorite: 'تمت الإضافة إلى المفضلة',
        removedFavorite: 'تمت الإزالة من المفضلة',
        demoFallback: 'خادم سينمانا غير متاح على هذه الشبكة — تم تفعيل وضع المعاينة',
        liveConnected: 'تم الاتصال بسيرفر سينمانا المباشر',
        liveFailed: 'تعذر الاتصال بسيرفر سينمانا (تأكد من الاتصال بشبكة شبكتي)',
        cacheCleared: 'تم مسح الكاش المؤقت مع الحفاظ على بياناتك',
        refreshed: 'جاري تحديث جميع القوائم...',
        dataCleared: 'تم مسح القائمة والبيانات المحلية',
        qualitySwitched: 'جودة الفيلم:',
        subtitleSwitched: 'الترجمة:'
      }
    },

    en: {
      appName: 'Cinemana',
      nav: {
        home: 'Home',
        search: 'Search',
        continueWatching: 'Continue',
        watchlist: 'My List',
        favorites: 'Favorites',
        history: 'History',
        movies: 'Movies',
        series: 'Series',
        anime: 'Anime',
        popular: 'Popular',
        settings: 'Settings'
      },
      sections: {
        featured: 'Featured on Cinemana',
        continueWatching: 'Continue Watching',
        recommended: 'You may also like'
      },
      actions: {
        playMovie: 'Play Movie',
        playEpisode: 'Play Episode',
        resumeWatch: 'Resume Watching',
        addWatchlist: '+ Add to My List',
        removeWatchlist: '✓ Remove from My List',
        addFavorite: '♡ Add to Favorites',
        removeFavorite: '♥ Remove from Favorites',
        more: 'More',
        back: 'Back',
        home: 'Home Page',
        filter: 'Filter',
        sort: 'Sort',
        applyFilter: 'Apply Filter',
        clearAll: 'Clear All',
        skipIntro: 'Skip Intro',
        allCategories: 'All',
        testConnection: 'Test Live Connection',
        playNow: 'Play Now',
        cancel: 'Cancel',
        showAll: 'Show All',
        loadMore: 'Load More',
        clearCache: 'Clear Cache',
        refreshAll: 'Refresh All',
        retry: 'Retry',
        switchServer: 'Switch Server',
        demoPreview: 'Demo Preview'
      },
      filter: {
        genres: 'Genres',
        rating: 'Rating',
        allRatings: 'Any',
        sortNew: 'New Videos',
        sortOld: 'Old Videos',
        sortYearNew: 'Newest Release Year',
        sortYearOld: 'Oldest Release Year',
        sortRating: 'Highest IMDb Rating',
        sortAlpha: 'Alphabetical'
      },
      meta: {
        movie: 'Movie',
        series: 'Series',
        episode: 'Episode',
        season: 'Season',
        director: 'Director:',
        cast: 'Cast:',
        day: 'Today',
        week: 'This Week',
        month: 'This Month'
      },
      search: {
        placeholder: 'Search movies & series',
        all: 'All',
        movies: 'Movies',
        series: 'Series',
        resultsFor: 'Results for',
        popularSuggestions: 'You may also like',
        noResults: 'No Results Found',
        recentSearches: 'Recent Searches',
        fuzzyHint: 'Showing close matches for',
        searching: 'Searching...'
      },
      player: {
        quality: 'Quality',
        qualityTitle: 'Video Quality',
        subtitles: 'Subtitles',
        selectSubtitle: 'Select Subtitle',
        subtitleAppearance: 'Appearance',
        episodes: 'Episodes',
        off: 'Off',
        textSize: 'Font Size',
        subStyle: 'Background',
        styleBox: 'Dark Box',
        styleOutline: 'Transparent Outline',
        bgDark: 'Dark',
        bgTransparent: 'Transparent',
        subColor: 'Text Color',
        colorWhite: 'White',
        colorYellow: 'Yellow',
        colorCyan: 'Cyan',
        colorGreen: 'Green',
        colorCream: 'Warm Cream',
        subSync: 'Timing Sync',
        buffering: 'Loading...',
        errorPlayback: 'Unable to play this file, try another quality',
        upNextIn: 'Next episode in',
        seconds: 'sec'
      },
      settings: {
        title: 'Settings',
        language: 'Interface Language',
        languageDesc: 'Instant switch between Arabic (RTL) and English (LTR)',
        connectionMode: 'Data Source',
        connectionDesc: 'Connects directly to Cinemana on Shabakaty / Earthlink network',
        modeAuto: 'Auto (Live + Preview)',
        modeLive: 'Live Cinemana Only',
        modeDemo: 'Offline Demo Preview',
        apiServer: 'Cinemana API Host',
        apiServerDesc: 'Choose active Cinemana host (auto-fails over if down)',
        quality: 'Default Quality',
        qualityDesc: 'Preferred resolution when starting playback',
        subtitleLang: 'Default Subtitle Language',
        subtitleSize: 'Subtitle Text Size',
        subtitleStyle: 'Subtitle Style',
        subtitleColor: 'Subtitle Color',
        parentalLevel: 'Parental Level',
        parentalDesc: 'Level 0 shows all catalog items',
        clearCache: 'Temporary Cache',
        clearCacheDesc: 'Clear cached lists only without removing favorites or watch progress',
        clearData: 'Local Watch Data',
        clearDataDesc: 'Clear My List, Favorites, History & Resume points',
        statusLive: 'Connected to Live Cinemana API',
        statusCached: 'Cached Mode (Checking Live Server)',
        statusOffline: 'Offline — Unable to reach Cinemana API',
        statusDemo: 'Demo Preview Mode (Outside Shabakaty Network)'
      },
      empty: {
        continueWatching: 'Nothing in progress yet',
        watchlist: 'Fill it by clicking "+ Add to My List" on movie details.',
        favorites: 'No favorites saved yet',
        history: 'Watch history is empty',
        generic: 'No Results Found',
        offlineTitle: 'Unable to reach Cinemana server',
        offlineDesc: 'Check your Shabakaty / Earthlink connection and press Retry, or try switching the API host.'
      },
      hints: {
        exitConfirm: 'Press Back again to exit Cinemana'
      },
      toasts: {
        addedWatchlist: 'Added to My List',
        removedWatchlist: 'Removed from My List',
        addedFavorite: 'Added to Favorites',
        removedFavorite: 'Removed from Favorites',
        demoFallback: 'Cinemana server unreachable — Demo Preview active',
        liveConnected: 'Connected to Live Cinemana server',
        liveFailed: 'Could not reach Cinemana server (Shabakaty network required)',
        cacheCleared: 'Temporary cache cleared (watch data preserved)',
        refreshed: 'Refreshing all content...',
        dataCleared: 'Local list and watch data cleared',
        qualitySwitched: 'Movie Quality:',
        subtitleSwitched: 'Subtitles:'
      }
    }
  };

  var currentLang = 'ar';

  var I18n = {
    setLang: function (lang) {
      currentLang = lang === 'en' ? 'en' : 'ar';
      document.documentElement.setAttribute('lang', currentLang);
      document.documentElement.setAttribute('dir', currentLang === 'ar' ? 'rtl' : 'ltr');
      if (document.body) {
        document.body.className = (currentLang === 'ar' ? 'arabic lang-ar' : 'lang-en');
      }
    },

    getLang: function () {
      return currentLang;
    },

    isRTL: function () {
      return currentLang === 'ar';
    },

    t: function (path) {
      var parts = path.split('.');
      var obj = TRANSLATIONS[currentLang] || TRANSLATIONS.ar;
      for (var i = 0; i < parts.length; i++) {
        if (obj && typeof obj === 'object' && parts[i] in obj) {
          obj = obj[parts[i]];
        } else {
          return path;
        }
      }
      return obj;
    },

    pickTitle: function (item) {
      if (!item) return '';
      if (currentLang === 'ar') {
        return item.ar_title || item.en_title || item.title || '';
      }
      return item.en_title || item.ar_title || item.title || '';
    },

    pickDesc: function (item) {
      if (!item) return '';
      if (currentLang === 'ar') {
        return item.ar_content || item.en_content || item.description || '';
      }
      return item.en_content || item.ar_content || item.description || '';
    }
  };

  global.CinemanaI18n = I18n;
})(window);
