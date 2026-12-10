/**
 * Background Generator — text-file batch parsing + category matching.
 *
 * One background per line. Each line: a name (e.g. 'Mountain Background',
 * 'Luxury Gold Background', 'Neon Bokeh') with an OPTIONAL quantity:
 *   'Name x10'   (case-insensitive 'x', optional spaces: 'Name x 10')
 *   'Name, 10'   (comma + number)
 * No quantity given  -> DEFAULT_QTY (5) designs for that line.
 * Blank lines are ignored; lines starting with '#' are comments.
 * A bare number ('91') means category #91.
 *
 * Matching (matchCategory) is deterministic and case-insensitive:
 * exact name > keyword/synonym hits > name-token overlap > group-name
 * overlap. Ties break towards the lowest category id. A line with no
 * confident match returns category null plus the best near-miss as
 * `suggestion`, so the UI can flag it instead of guessing wrong.
 *
 * Works in the browser/renderer and in Node. UMD-style export so it
 * loads via <script> or require(). Category data comes from the global
 * BGCategories in the browser, or require('./categories.js') in Node;
 * callers may also pass the data explicitly as the last argument.
 */
(function (root, factory) {
  const data = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  root.BGBatch = data;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // Default designs per line when the line gives no quantity. Same as
  // the single-generate quantity input's default (5).
  var DEFAULT_QTY = 5;
  var MAX_QTY = 500; // same cap as the single-generate quantity input
  var CONFIDENT_SCORE = 40; // >= this: the match is trusted
  var SUGGEST_SCORE = 10;   // >= this: show as a near-miss suggestion

  function resolveCategories(data) {
    if (data && data.categories) return data;
    try {
      if (typeof BGCategories !== 'undefined' && BGCategories && BGCategories.categories) return BGCategories;
    } catch (e) { /* not loaded as a global yet */ }
    try {
      if (typeof require === 'function') return require('./categories.js');
    } catch (e) { /* no categories module available */ }
    return null;
  }

  function norm(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/['’]/g, '')            // Mother's -> mothers (both sides)
      .replace(/[.,;:!?()"'“”‘’—–\-/\\&+]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  // Tiny stemmer so plurals still match: mountains -> mountain,
  // galaxies -> galaxy, flowers -> flower. Applied to both sides.
  function stem(w) {
    if (w.length <= 3) return w;
    if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
    if (/es$/.test(w)) return w.slice(0, -2);
    if (/s$/.test(w)) return w.slice(0, -1);
    return w;
  }

  // Keyword -> target category name. Bengali + English. A keyword maps
  // to the single most representative category for that word; phrases
  // (e.g. 'black and gold') win over single words through token scoring.
  // Required coverage: mountain/পাহাড় -> Mountain, gold/সোনা/luxury ->
  // Luxury, galaxy/space/stars/নক্ষত্র -> Galaxy, bokeh -> Bokeh.
  var SYNONYMS = [
    // A — Abstract & Modern
    ['abstract', 'Abstract Background'], ['fluid', 'Fluid Abstract Background'],
    ['liquid', 'Liquid Wave Background'], ['liquid wave', 'Liquid Wave Background'],
    ['mesh gradient', 'Mesh Gradient Background'], ['colorful abstract', 'Colorful Abstract Background'],
    ['minimal abstract', 'Minimal Abstract Background'], ['geometric abstract', 'Geometric Abstract Background'],
    ['modern abstract', 'Modern Abstract Background'], ['futuristic abstract', 'Futuristic Abstract Background'],
    ['organic shapes', 'Organic Shapes Background'], ['wavy abstract', 'Wavy Abstract Background'],
    ['dynamic flow', 'Dynamic Flow Background'], ['layered abstract', 'Layered Abstract Background'],
    ['3d abstract', '3D Abstract Background'], ['modern', 'Modern Abstract Background'],
    ['futuristic', 'Futuristic Abstract Background'],
    // B — Gradient & Color
    ['gradient', 'Gradient Background'], ['গ্রেডিয়েন্ট', 'Gradient Background'],
    ['linear gradient', 'Linear Gradient Background'], ['radial gradient', 'Radial Gradient Background'],
    ['pastel gradient', 'Pastel Gradient Background'], ['neon gradient', 'Neon Gradient Background'],
    ['sunset gradient', 'Sunset Gradient Background'], ['rainbow', 'Rainbow Gradient Background'],
    ['duotone', 'Duotone Background'], ['multicolor', 'Multicolor Gradient Background'],
    ['monochrome', 'Monochrome Background'], ['soft color', 'Soft Color Background'],
    ['dark gradient', 'Dark Gradient Background'], ['warm gradient', 'Warm Gradient Background'],
    ['cool gradient', 'Cool Gradient Background'], ['metallic gradient', 'Metallic Gradient Background'],
    // C — Texture
    ['texture', 'Paper Texture Background'], ['paper', 'Paper Texture Background'],
    ['marble', 'Marble Texture Background'], ['মার্বেল', 'Marble Texture Background'],
    ['concrete', 'Concrete Texture Background'], ['wood', 'Wood Texture Background'],
    ['wooden', 'Wood Texture Background'], ['fabric', 'Fabric Texture Background'],
    ['leather', 'Leather Texture Background'], ['metal', 'Metal Texture Background'],
    ['gold foil', 'Gold Foil Texture Background'], ['silver foil', 'Silver Foil Texture Background'],
    ['grunge', 'Grunge Texture Background'], ['noise', 'Noise Texture Background'],
    ['grain', 'Grain Texture Background'], ['sand', 'Sand Texture Background'],
    ['stone', 'Stone Texture Background'], ['rust', 'Rust Texture Background'],
    ['water texture', 'Water Texture Background'], ['glass', 'Glass Texture Background'],
    ['plastic', 'Plastic Texture Background'], ['canvas', 'Canvas Texture Background'],
    ['vintage paper', 'Vintage Paper Background'],
    // D — Geometric & Pattern
    ['pattern', 'Geometric Pattern Background'], ['seamless', 'Seamless Pattern Background'],
    ['hexagon', 'Hexagon Pattern Background'], ['circle', 'Circle Pattern Background'],
    ['square', 'Square Pattern Background'], ['triangle', 'Triangle Pattern Background'],
    ['line pattern', 'Line Pattern Background'], ['dot', 'Dot Pattern Background'],
    ['grid', 'Grid Pattern Background'], ['wave pattern', 'Wave Pattern Background'],
    ['zigzag', 'Zigzag Pattern Background'], ['checkerboard', 'Checkerboard Pattern Background'],
    ['halftone', 'Halftone Pattern Background'], ['isometric', 'Isometric Pattern Background'],
    ['art deco', 'Art Deco Pattern Background'], ['optical', 'Optical Pattern Background'],
    ['memphis', 'Memphis Pattern Background'], ['floral pattern', 'Floral Pattern Background'],
    ['mandala', 'Mandala Pattern Background'], ['abstract repeat', 'Abstract Repeat Pattern Background'],
    // E — 3D & Futuristic
    ['3d', '3D Render Background'], ['থ্রিডি', '3D Render Background'],
    ['3d render', '3D Render Background'], ['3d shapes', '3D Shapes Background'],
    ['3d sphere', '3D Sphere Background'], ['3d cube', '3D Cube Background'],
    ['3d blob', '3D Blob Background'], ['3d wave', '3D Wave Background'],
    ['3d liquid', '3D Liquid Background'], ['glassmorphism', 'Glassmorphism Background'],
    ['neumorphism', 'Neumorphism Background'], ['holographic', 'Holographic Background'],
    ['iridescent', 'Iridescent Background'], ['chrome', 'Chrome Background'],
    ['metallic 3d', 'Metallic 3D Background'], ['cyberpunk', 'Cyberpunk Background'],
    ['sci-fi', 'Sci-Fi Background'], ['sci fi', 'Sci-Fi Background'],
    ['digital technology', 'Digital Technology Background'],
    ['futuristic grid', 'Futuristic Grid Background'],
    ['virtual reality', 'Virtual Reality Background'], ['vr', 'Virtual Reality Background'],
    ['ai technology', 'AI Technology Background'], ['ai', 'AI Technology Background'],
    ['data network', 'Data Network Background'], ['digital', 'Digital Technology Background'],
    // F — Nature & Environmental
    ['mountain', 'Mountain Background'], ['পাহাড়', 'Mountain Background'],
    ['forest', 'Forest Background'], ['বন', 'Forest Background'], ['জঙ্গল', 'Forest Background'],
    ['ocean', 'Ocean Background'], ['সমুদ্র', 'Ocean Background'], ['সাগর', 'Ocean Background'],
    ['beach', 'Beach Background'], ['সৈকত', 'Beach Background'],
    ['waterfall', 'Waterfall Background'], ['ঝরনা', 'Waterfall Background'],
    ['sky', 'Sky Background'], ['আকাশ', 'Sky Background'],
    ['cloud', 'Cloud Background'], ['মেঘ', 'Cloud Background'],
    ['sunset', 'Sunset Background'], ['সূর্যাস্ত', 'Sunset Background'],
    ['sunrise', 'Sunrise Background'], ['সূর্যোদয়', 'Sunrise Background'],
    ['lake', 'Lake Background'], ['হ্রদ', 'Lake Background'],
    ['desert', 'Desert Background'], ['মরুভূমি', 'Desert Background'],
    ['tropical', 'Tropical Background'],
    ['flower', 'Flower Background'], ['ফুল', 'Flower Background'],
    ['botanical', 'Botanical Background'],
    ['leaf', 'Leaf Background'], ['পাতা', 'Leaf Background'],
    ['grass', 'Grass Background'], ['ঘাস', 'Grass Background'],
    ['rain', 'Rain Background'], ['বৃষ্টি', 'Rain Background'],
    ['snow', 'Snow Background'], ['তুষার', 'Snow Background'], ['বরফ', 'Snow Background'],
    ['winter', 'Winter Nature Background'], ['শীত', 'Winter Nature Background'],
    ['spring', 'Spring Nature Background'], ['বসন্ত', 'Spring Nature Background'],
    ['autumn', 'Autumn Nature Background'], ['শরৎ', 'Autumn Nature Background'],
    ['summer', 'Summer Nature Background'], ['গ্রীষ্ম', 'Summer Nature Background'],
    ['underwater', 'Underwater Background'],
    ['aurora', 'Aurora Background'], ['অরোরা', 'Aurora Background'],
    ['nature', 'Mountain Background'],
    // G — Business & Professional
    ['corporate', 'Corporate Background'], ['business', 'Business Presentation Background'],
    ['office', 'Office Background'], ['professional', 'Professional Background'],
    ['finance', 'Finance Background'], ['banking', 'Banking Background'],
    ['marketing', 'Marketing Background'], ['startup', 'Startup Background'],
    ['education', 'Education Background'], ['healthcare', 'Healthcare Background'],
    ['medical', 'Medical Background'], ['real estate', 'Real Estate Background'],
    ['legal', 'Legal Business Background'], ['consulting', 'Consulting Background'],
    ['data analytics', 'Data Analytics Background'], ['cyber security', 'Cyber Security Background'],
    ['e-commerce', 'E-commerce Background'], ['ecommerce', 'E-commerce Background'],
    ['digital marketing', 'Digital Marketing Background'],
    ['technology business', 'Technology Business Background'],
    // H — Luxury & Premium
    ['luxury', 'Luxury Background'], ['বিলাসবহুল', 'Luxury Background'],
    ['gold', 'Luxury Background'], ['সোনা', 'Luxury Background'],
    ['golden', 'Golden Background'], ['black and gold', 'Black and Gold Background'],
    ['silver', 'Silver Background'], ['rose gold', 'Rose Gold Background'],
    ['royal', 'Royal Background'], ['elegant', 'Elegant Background'],
    ['premium', 'Premium Background'], ['diamond', 'Diamond Background'],
    ['pearl', 'Pearl Background'], ['velvet', 'Velvet Background'],
    ['satin', 'Satin Background'], ['champagne', 'Champagne Background'],
    ['luxury marble', 'Luxury Marble Background'], ['dark luxury', 'Dark Luxury Background'],
    // I — Minimalist & Clean
    ['minimalist', 'Minimalist Background'], ['minimal', 'Minimalist Background'],
    ['white', 'White Background'], ['black', 'Black Background'],
    ['beige', 'Beige Background'], ['neutral', 'Neutral Background'],
    ['pastel', 'Pastel Background'], ['clean', 'Clean Background'],
    ['simple', 'Simple Background'], ['soft', 'Soft Background'],
    ['elegant minimal', 'Elegant Minimal Background'],
    ['negative space', 'Negative Space Background'], ['copy space', 'Copy Space Background'],
    ['minimal line', 'Minimal Line Background'],
    ['monochrome minimal', 'Monochrome Minimal Background'],
    ['scandinavian', 'Scandinavian Background'],
    // J — Light & Special Effects
    ['bokeh', 'Bokeh Background'], ['বোকেহ', 'Bokeh Background'],
    ['light effect', 'Light Effect Background'], ['lens flare', 'Lens Flare Background'],
    ['glow', 'Glow Effect Background'], ['light leak', 'Light Leak Background'],
    ['sparkle', 'Sparkle Background'], ['glitter', 'Glitter Background'],
    ['particle', 'Particle Background'], ['dust', 'Dust Background'],
    ['smoke', 'Smoke Background'], ['fire', 'Fire Background'],
    ['energy', 'Energy Background'], ['lightning', 'Lightning Background'],
    ['বজ্রপাত', 'Lightning Background'],
    ['neon light', 'Neon Light Background'], ['rainbow light', 'Rainbow Light Background'],
    ['neon', 'Neon Light Background'], ['নিয়ন', 'Neon Light Background'],
    ['light', 'Light Effect Background'],
    // K — Social Media & Marketing
    ['instagram', 'Instagram Background'], ['facebook', 'Facebook Background'],
    ['youtube', 'YouTube Background'], ['tiktok', 'TikTok Background'],
    ['pinterest', 'Pinterest Background'], ['social media', 'Social Media Post Background'],
    ['promotional', 'Promotional Background'], ['advertising', 'Advertising Background'],
    ['sale', 'Sale Background'], ['discount', 'Discount Background'],
    ['product promotion', 'Product Promotion Background'],
    ['marketing banner', 'Marketing Banner Background'],
    ['website hero', 'Website Hero Background'], ['website header', 'Website Header Background'],
    ['email header', 'Email Header Background'], ['newsletter', 'Newsletter Background'],
    ['podcast', 'Podcast Background'], ['webinar', 'Webinar Background'],
    ['digital campaign', 'Digital Campaign Background'],
    // L — Seasonal & Holiday
    ['christmas', 'Christmas Background'], ['বড়দিন', 'Christmas Background'],
    ['new year', 'New Year Background'], ['valentine', "Valentine's Day Background"],
    ['halloween', 'Halloween Background'], ['easter', 'Easter Background'],
    ['thanksgiving', 'Thanksgiving Background'],
    ["mother's day", "Mother's Day Background"], ["father's day", "Father's Day Background"],
    ['independence day', 'Independence Day Background'],
    ['birthday', 'Birthday Background'], ['জন্মদিন', 'Birthday Background'],
    ['wedding', 'Wedding Background'], ['বিয়ে', 'Wedding Background'],
    ['anniversary', 'Anniversary Background'], ['graduation', 'Graduation Background'],
    ['party', 'Party Background'], ['celebration', 'Celebration Background'],
    ['eid', 'Eid Background'], ['ঈদ', 'Eid Background'],
    ['ramadan', 'Ramadan Background'], ['রমজান', 'Ramadan Background'],
    ['diwali', 'Diwali Background'], ['দীপাবলি', 'Diwali Background'],
    ['lunar new year', 'Lunar New Year Background'], ['black friday', 'Black Friday Background'],
    // M — Fashion, Beauty & Lifestyle
    ['fashion', 'Fashion Background'], ['beauty', 'Beauty Background'],
    ['cosmetic', 'Cosmetic Background'], ['skincare', 'Skincare Background'],
    ['makeup', 'Makeup Background'], ['perfume', 'Perfume Background'],
    ['jewelry', 'Jewelry Background'], ['spa', 'Spa Background'],
    ['wellness', 'Wellness Background'], ['feminine', 'Feminine Background'],
    ['luxury lifestyle', 'Luxury Lifestyle Background'], ['romantic', 'Romantic Background'],
    ['aesthetic', 'Aesthetic Background'], ['cute', 'Cute Background'],
    ['girly', 'Girly Background'], ['vintage fashion', 'Vintage Fashion Background'],
    ['editorial', 'Editorial Background'], ['nail art', 'Nail Art Background'],
    ['haircare', 'Haircare Background'], ['self care', 'Self Care Background'],
    // N — Food & Beverage
    ['food', 'Food Background'], ['খাবার', 'Food Background'],
    ['fruit', 'Fruit Background'], ['ফল', 'Fruit Background'],
    ['vegetable', 'Vegetable Background'], ['সবজি', 'Vegetable Background'],
    ['coffee', 'Coffee Background'], ['কফি', 'Coffee Background'],
    ['tea', 'Tea Background'], ['চা', 'Tea Background'],
    ['chocolate', 'Chocolate Background'], ['চকলেট', 'Chocolate Background'],
    ['bakery', 'Bakery Background'], ['restaurant', 'Restaurant Background'],
    ['kitchen', 'Kitchen Background'], ['organic food', 'Organic Food Background'],
    ['healthy food', 'Healthy Food Background'], ['fast food', 'Fast Food Background'],
    ['beverage', 'Beverage Background'], ['cocktail', 'Cocktail Background'],
    ['spice', 'Spice Background'], ['মসলা', 'Spice Background'],
    // O — Artistic & Creative
    ['watercolor', 'Watercolor Background'], ['জলরঙ', 'Watercolor Background'],
    ['oil painting', 'Oil Painting Background'], ['acrylic', 'Acrylic Painting Background'],
    ['ink', 'Ink Background'], ['কালি', 'Ink Background'],
    ['brush stroke', 'Brush Stroke Background'], ['hand drawn', 'Hand Drawn Background'],
    ['sketch', 'Sketch Background'], ['artistic paint', 'Artistic Paint Background'],
    ['abstract painting', 'Abstract Painting Background'], ['collage', 'Collage Background'],
    ['paper cut', 'Paper Cut Background'], ['cutout', 'Cutout Background'],
    ['torn paper', 'Torn Paper Background'], ['origami', 'Origami Background'],
    ['doodle', 'Doodle Background'], ['chalkboard', 'Chalkboard Background'],
    ['graffiti', 'Graffiti Background'], ['pop art', 'Pop Art Background'],
    ['psychedelic', 'Psychedelic Background'], ['surreal', 'Surreal Background'],
    // P — Space, Galaxy & Astronomy
    ['galaxy', 'Galaxy Background'], ['গ্যালাক্সি', 'Galaxy Background'],
    ['universe', 'Universe Background'], ['planet', 'Planet Background'],
    ['গ্রহ', 'Planet Background'], ['nebula', 'Nebula Background'],
    ['starry sky', 'Starry Sky Background'], ['milky way', 'Milky Way Background'],
    ['solar system', 'Solar System Background'], ['moon', 'Moon Background'],
    ['চাঁদ', 'Moon Background'], ['earth', 'Earth Background'],
    ['পৃথিবী', 'Earth Background'], ['cosmic', 'Cosmic Background'],
    ['deep space', 'Deep Space Background'], ['astronaut', 'Astronaut Background'],
    ['meteor', 'Meteor Background'], ['space station', 'Space Station Background'],
    ['celestial', 'Celestial Background'],
    ['space', 'Galaxy Background'], ['মহাকাশ', 'Galaxy Background'],
    ['stars', 'Galaxy Background'], ['নক্ষত্র', 'Galaxy Background'],
    ['star', 'Starry Sky Background'], ['তারা', 'Galaxy Background'],
    // Q — Vintage, Retro & Nostalgic
    ['vintage', 'Vintage Background'], ['retro', 'Retro Background'],
    ['y2k', 'Y2K Background'], ['80s', '80s Background'], ['90s', '90s Background'],
    ['grunge retro', 'Grunge Retro Background'], ['old paper', 'Old Paper Background'],
    ['antique', 'Antique Background'], ['retro futuristic', 'Retro Futuristic Background'],
    ['vintage floral', 'Vintage Floral Background'],
    ['vintage poster', 'Vintage Poster Background'],
    ['retro wave', 'Retro Wave Background'], ['disco', 'Disco Background'],
    ['classic pattern', 'Classic Pattern Background'], ['nostalgic', 'Nostalgic Background'],
    // R — Architecture & Interior
    ['architecture', 'Architecture Background'], ['interior', 'Interior Design Background'],
    ['modern interior', 'Modern Interior Background'],
    ['luxury interior', 'Luxury Interior Background'], ['wall', 'Wall Background'],
    ['brick wall', 'Brick Wall Background'], ['cement', 'Cement Wall Background'],
    ['tile', 'Tile Background'], ['floor', 'Floor Texture Background'],
    ['marble interior', 'Marble Interior Background'],
    ['wooden wall', 'Wooden Wall Background'], ['window', 'Window Background'],
    ['urban', 'Urban Background'], ['cityscape', 'Cityscape Background'],
    ['building', 'Building Background'],
    // S — Science, Technology & Digital
    ['circuit board', 'Circuit Board Background'],
    ['computer', 'Computer Technology Background'],
    ['programming', 'Programming Background'], ['coding', 'Coding Background'],
    ['blockchain', 'Blockchain Background'],
    ['cryptocurrency', 'Cryptocurrency Background'], ['crypto', 'Cryptocurrency Background'],
    ['fintech', 'Fintech Background'], ['cloud', 'Cloud Computing Background'],
    ['big data', 'Big Data Background'], ['network', 'Network Connection Background'],
    ['security', 'Digital Security Background'], ['quantum', 'Quantum Computing Background'],
    ['robotics', 'Robotics Background'], ['machine learning', 'Machine Learning Background'],
    ['matrix', 'Digital Matrix Background'], ['binary', 'Binary Code Background'],
    ['server', 'Server Background'], ['microchip', 'Microchip Background'],
    ['semiconductor', 'Semiconductor Background'], ['innovation', 'Innovation Background'],
    ['tech', 'Computer Technology Background'], ['টেক', 'Computer Technology Background'],
    ['technology', 'Computer Technology Background'],
    // T — Special Design & Print
    ['presentation', 'Presentation Slide Background'],
    ['powerpoint', 'PowerPoint Background'], ['poster', 'Poster Background'],
    ['flyer', 'Flyer Background'], ['brochure', 'Brochure Background'],
    ['business card', 'Business Card Background'],
    ['invitation', 'Invitation Card Background'],
    ['greeting card', 'Greeting Card Background'], ['certificate', 'Certificate Background'],
    ['book cover', 'Book Cover Background'], ['magazine', 'Magazine Background'],
    ['packaging', 'Packaging Background'], ['label', 'Label Background'],
    ['mockup', 'Product Mockup Background'], ['wallpaper', 'Wallpaper Background'],
    ['desktop wallpaper', 'Desktop Wallpaper Background'],
    ['mobile wallpaper', 'Mobile Wallpaper Background'],
    ['youtube thumbnail', 'YouTube Thumbnail Background'],
    ['banner', 'Banner Background'], ['header', 'Header Background'],
  ];

  // Target category name -> its keywords (built once).
  var SYNONYM_TARGETS = {};
  SYNONYMS.forEach(function (pair) {
    var kw = norm(pair[0]), target = pair[1];
    if (!kw) return;
    (SYNONYM_TARGETS[target] = SYNONYM_TARGETS[target] || []).push(kw);
  });

  function findCategoryById(id, data) {
    var cats = resolveCategories(data);
    if (!cats) return null;
    for (var i = 0; i < cats.categories.length; i++) {
      if (cats.categories[i].id === id) return cats.categories[i];
    }
    return null;
  }

  function findCategoryByName(name, data) {
    var cats = resolveCategories(data);
    if (!cats) return null;
    var n = norm(name);
    for (var i = 0; i < cats.categories.length; i++) {
      if (norm(cats.categories[i].name) === n) return cats.categories[i];
    }
    return null;
  }

  // Does keyword kw appear in the query? Whole-word for single words
  // (so 'ai' never matches inside another word), substring for phrases.
  // A longer query word starting with the keyword also counts
  // (mountains -> mountain, flowers -> flower).
  function keywordInQuery(kw, q, qTokens) {
    if (kw.indexOf(' ') >= 0) return (' ' + q + ' ').indexOf(' ' + kw + ' ') >= 0;
    for (var i = 0; i < qTokens.length; i++) {
      var t = qTokens[i];
      if (t === kw) return true;
      if (kw.length >= 4 && t.indexOf(kw) === 0) return true;
      if (stem(t) === stem(kw)) return true;
    }
    return false;
  }

  // Score one candidate category against the query (0..100).
  // Exact name = 100. Otherwise: +20 per exact name-token match,
  // +15 per stem match (plurals), +10 per prefix match, +40 per
  // synonym-keyword hit for this category, +5 per group-name token.
  function scoreCategory(q, qTokens, cat) {
    var nameNorm = norm(cat.name);
    var nameNoBg = nameNorm.replace(/\sbackground$/, '');
    if (q === nameNorm || q === nameNoBg) return { score: 100, hits: [] };
    var nameTokens = nameNoBg.split(' ').filter(Boolean);
    var score = 0, hits = [];
    qTokens.forEach(function (t) {
      var matched = false;
      for (var i = 0; i < nameTokens.length; i++) {
        var nt = nameTokens[i];
        if (t === nt) { score += 20; matched = true; break; }
        if (stem(t) === stem(nt)) { score += 15; matched = true; break; }
      }
      if (!matched) {
        for (var j = 0; j < nameTokens.length; j++) {
          var nt2 = nameTokens[j];
          if (t.length >= 3 && nt2.length >= 3 && (nt2.indexOf(t) === 0 || t.indexOf(nt2) === 0)) { score += 10; break; }
        }
      }
    });
    var kws = SYNONYM_TARGETS[cat.name] || [];
    kws.forEach(function (kw) {
      if (keywordInQuery(kw, q, qTokens)) { score += 40; hits.push(kw); }
    });
    var gTokens = norm(cat.groupName).split(' ').filter(Boolean);
    qTokens.forEach(function (t) { if (gTokens.indexOf(t) >= 0) score += 5; });
    return { score: score, hits: hits };
  }

  // Match one line's name to the best category.
  // Returns { input, category|null, score, confident, reason,
  //           suggestion|null, keywordHits[] }.
  // Deterministic: categories are scanned in id order and a candidate
  // only wins on a strictly higher score, so ties go to the lowest id.
  function matchCategory(text, data) {
    var cats = resolveCategories(data);
    var input = String(text == null ? '' : text).trim();
    var q = norm(input);
    var out = { input: input, category: null, score: 0, confident: false, reason: 'কোনো ক্যাটাগরি মেলেনি', suggestion: null, keywordHits: [] };
    if (!cats || !cats.categories || !q) return out;
    // Bare number -> category id (e.g. '91' -> category 91).
    if (/^\d+$/.test(q)) {
      var id = parseInt(q, 10);
      var byId = findCategoryById(id, cats);
      if (byId) {
        out.category = byId; out.score = 100; out.confident = true;
        out.reason = 'নম্বর মিলেছে (#' + id + ')';
        return out;
      }
      out.reason = 'নম্বরটি কোনো ক্যাটাগরি নয় (' + id + ' — ১–৩৬০ এর মধ্যে হতে হবে)';
      return out;
    }
    var qTokens = q.split(' ').filter(Boolean);
    var best = null, bestScore = 0, bestHits = [];
    cats.categories.forEach(function (cat) {
      var r = scoreCategory(q, qTokens, cat);
      if (r.score > bestScore) { bestScore = r.score; best = cat; bestHits = r.hits; }
    });
    if (best && bestScore >= CONFIDENT_SCORE) {
      out.category = best; out.score = bestScore; out.confident = true;
      out.keywordHits = bestHits;
      out.reason = bestScore >= 100 ? 'নাম হুবহু মিলেছে'
        : bestHits.length ? 'কীওয়ার্ড মিলেছে: ' + bestHits.join(', ') : 'নাম মিলেছে';
      return out;
    }
    out.score = bestScore;
    if (best && bestScore >= SUGGEST_SCORE) {
      out.suggestion = best;
      out.reason = 'নিশ্চিত মিল পাওয়া যায়নি — কাছাকাছি: ' + best.id + '. ' + best.name;
    }
    return out;
  }

  // Split one line into { name, qty } — qty null when the line gives none.
  // 'Name x10' / 'Name x 10' (case-insensitive x) and 'Name, 10' are
  // recognised. A name that merely contains the letter x (e.g. 'Fox
  // Background') has no trailing x+digits, so it is never mis-parsed.
  function parseLineQty(raw) {
    var text = String(raw).trim();
    var m = text.match(/^(.*?)\s*[x×]\s*(\d+)\s*$/i);
    if (m && m[1].trim()) return { name: m[1].trim(), qty: parseInt(m[2], 10) };
    m = text.match(/^(.*?),\s*(\d+)\s*$/);
    if (m && m[1].trim()) return { name: m[1].trim(), qty: parseInt(m[2], 10) };
    return { name: text, qty: null };
  }

  // Parse whole pasted/file text into lines.
  // Returns { lines, items, totalQty, matched, unmatched } where lines
  // keep comments too ({type:'comment'}) and items are the generatable
  // lines ({type:'item', raw, name, qty, match}).
  function parseBatchText(text, data) {
    var cats = resolveCategories(data);
    var lines = [];
    String(text == null ? '' : text).split(/\r\n|\r|\n/).forEach(function (rawLine) {
      var raw = rawLine.trim();
      if (!raw) return; // blank line — ignored
      if (raw.charAt(0) === '#') { lines.push({ type: 'comment', raw: raw, text: raw.slice(1).trim() }); return; }
      var pq = parseLineQty(raw);
      var qty = pq.qty == null ? DEFAULT_QTY : Math.max(1, Math.min(MAX_QTY, pq.qty));
      lines.push({ type: 'item', raw: raw, name: pq.name, qty: qty, match: matchCategory(pq.name, cats) });
    });
    var items = lines.filter(function (l) { return l.type === 'item'; });
    var totalQty = 0, matched = 0, unmatched = 0;
    items.forEach(function (it) {
      totalQty += it.qty;
      if (it.match.confident) matched++; else unmatched++;
    });
    return { lines: lines, items: items, totalQty: totalQty, matched: matched, unmatched: unmatched };
  }

  return {
    parseBatchText: parseBatchText,
    matchCategory: matchCategory,
    findCategoryById: findCategoryById,
    findCategoryByName: findCategoryByName,
    DEFAULT_QTY: DEFAULT_QTY,
    MAX_QTY: MAX_QTY,
    CONFIDENT_SCORE: CONFIDENT_SCORE,
    SUGGEST_SCORE: SUGGEST_SCORE,
    SYNONYM_COUNT: SYNONYMS.length,
  };
});
