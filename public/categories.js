/**
 * Background Generator — category data (data-only, no logic).
 * Full 360 categories grouped A–T, exactly as in the Background
 * Generator spec. Works in the browser/renderer and in Node.
 * UMD-style export so it loads via <script> or require().
 */
(function (root, factory) {
  const data = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  root.BGCategories = data;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const groups = [
    { letter: 'A', name: 'Abstract & Modern Backgrounds', items: [
      'Abstract Background', '3D Abstract Background', 'Fluid Abstract Background',
      'Liquid Wave Background', 'Gradient Background', 'Mesh Gradient Background',
      'Colorful Abstract Background', 'Minimal Abstract Background',
      'Geometric Abstract Background', 'Modern Abstract Background',
      'Futuristic Abstract Background', 'Organic Shapes Background',
      'Wavy Abstract Background', 'Dynamic Flow Background', 'Layered Abstract Background'] },
    { letter: 'B', name: 'Gradient & Color Backgrounds', items: [
      'Linear Gradient Background', 'Radial Gradient Background',
      'Mesh Gradient Background', 'Pastel Gradient Background',
      'Neon Gradient Background', 'Sunset Gradient Background',
      'Rainbow Gradient Background', 'Duotone Background',
      'Multicolor Gradient Background', 'Monochrome Background',
      'Soft Color Background', 'Dark Gradient Background',
      'Warm Gradient Background', 'Cool Gradient Background',
      'Metallic Gradient Background'] },
    { letter: 'C', name: 'Texture Backgrounds', items: [
      'Paper Texture Background', 'Marble Texture Background',
      'Concrete Texture Background', 'Wood Texture Background',
      'Fabric Texture Background', 'Leather Texture Background',
      'Metal Texture Background', 'Gold Foil Texture Background',
      'Silver Foil Texture Background', 'Grunge Texture Background',
      'Noise Texture Background', 'Grain Texture Background',
      'Sand Texture Background', 'Stone Texture Background',
      'Rust Texture Background', 'Water Texture Background',
      'Glass Texture Background', 'Plastic Texture Background',
      'Canvas Texture Background', 'Vintage Paper Texture Background'] },
    { letter: 'D', name: 'Geometric & Pattern Backgrounds', items: [
      'Geometric Pattern Background', 'Seamless Pattern Background',
      'Hexagon Pattern Background', 'Circle Pattern Background',
      'Square Pattern Background', 'Triangle Pattern Background',
      'Line Pattern Background', 'Dot Pattern Background',
      'Grid Pattern Background', 'Wave Pattern Background',
      'Zigzag Pattern Background', 'Checkerboard Pattern Background',
      'Halftone Pattern Background', 'Isometric Pattern Background',
      'Art Deco Pattern Background', 'Optical Pattern Background',
      'Memphis Pattern Background', 'Floral Pattern Background',
      'Mandala Pattern Background', 'Abstract Repeat Pattern Background'] },
    { letter: 'E', name: '3D & Futuristic Backgrounds', items: [
      '3D Render Background', '3D Shapes Background', '3D Sphere Background',
      '3D Cube Background', '3D Blob Background', '3D Wave Background',
      '3D Liquid Background', 'Glassmorphism Background', 'Neumorphism Background',
      'Holographic Background', 'Iridescent Background', 'Chrome Background',
      'Metallic 3D Background', 'Cyberpunk Background', 'Sci-Fi Background',
      'Digital Technology Background', 'Futuristic Grid Background',
      'Virtual Reality Background', 'AI Technology Background',
      'Data Network Background'] },
    { letter: 'F', name: 'Nature & Environmental Backgrounds', items: [
      'Mountain Background', 'Forest Background', 'Ocean Background',
      'Beach Background', 'Waterfall Background', 'Sky Background',
      'Cloud Background', 'Sunset Background', 'Sunrise Background',
      'Lake Background', 'Desert Background', 'Tropical Background',
      'Flower Background', 'Botanical Background', 'Leaf Background',
      'Grass Background', 'Rain Background', 'Snow Background',
      'Winter Nature Background', 'Spring Nature Background',
      'Autumn Nature Background', 'Summer Nature Background',
      'Underwater Background', 'Aurora Background', 'Space Nature Background'] },
    { letter: 'G', name: 'Business & Professional Backgrounds', items: [
      'Corporate Background', 'Business Presentation Background', 'Office Background',
      'Professional Background', 'Finance Background', 'Banking Background',
      'Marketing Background', 'Technology Business Background', 'Startup Background',
      'Education Background', 'Healthcare Background', 'Medical Background',
      'Real Estate Background', 'Legal Business Background', 'Consulting Background',
      'Data Analytics Background', 'Cyber Security Background',
      'Artificial Intelligence Business Background', 'E-commerce Background',
      'Digital Marketing Background'] },
    { letter: 'H', name: 'Luxury & Premium Backgrounds', items: [
      'Luxury Background', 'Black and Gold Background', 'Golden Background',
      'Silver Background', 'Rose Gold Background', 'Royal Background',
      'Elegant Background', 'Premium Background', 'Diamond Background',
      'Pearl Background', 'Velvet Background', 'Satin Background',
      'Champagne Background', 'Luxury Marble Background', 'Dark Luxury Background'] },
    { letter: 'I', name: 'Minimalist & Clean Backgrounds', items: [
      'Minimalist Background', 'White Background', 'Black Background',
      'Beige Background', 'Neutral Background', 'Pastel Background',
      'Clean Background', 'Simple Background', 'Soft Background',
      'Elegant Minimal Background', 'Negative Space Background',
      'Copy Space Background', 'Minimal Line Background',
      'Monochrome Minimal Background', 'Scandinavian Background'] },
    { letter: 'J', name: 'Light & Special Effects Backgrounds', items: [
      'Bokeh Background', 'Light Effect Background', 'Lens Flare Background',
      'Glow Effect Background', 'Light Leak Background', 'Sparkle Background',
      'Glitter Background', 'Particle Background', 'Dust Background',
      'Smoke Background', 'Fire Background', 'Energy Background',
      'Lightning Background', 'Neon Light Background', 'Rainbow Light Background'] },
    { letter: 'K', name: 'Social Media & Marketing Backgrounds', items: [
      'Instagram Background', 'Facebook Background', 'YouTube Background',
      'TikTok Background', 'Pinterest Background', 'Social Media Post Background',
      'Social Media Story Background', 'Promotional Background',
      'Advertising Background', 'Sale Background', 'Discount Background',
      'Product Promotion Background', 'Marketing Banner Background',
      'Website Hero Background', 'Website Header Background',
      'Email Header Background', 'Newsletter Background', 'Podcast Background',
      'Webinar Background', 'Digital Campaign Background'] },
    { letter: 'L', name: 'Seasonal & Holiday Backgrounds', items: [
      'Christmas Background', 'New Year Background', "Valentine's Day Background",
      'Halloween Background', 'Easter Background', 'Thanksgiving Background',
      "Mother's Day Background", "Father's Day Background",
      'Independence Day Background', 'Birthday Background', 'Wedding Background',
      'Anniversary Background', 'Graduation Background', 'Party Background',
      'Celebration Background', 'Eid Background', 'Ramadan Background',
      'Diwali Background', 'Lunar New Year Background', 'Black Friday Background'] },
    { letter: 'M', name: 'Fashion, Beauty & Lifestyle Backgrounds', items: [
      'Fashion Background', 'Beauty Background', 'Cosmetic Background',
      'Skincare Background', 'Makeup Background', 'Perfume Background',
      'Jewelry Background', 'Spa Background', 'Wellness Background',
      'Feminine Background', 'Luxury Lifestyle Background', 'Romantic Background',
      'Aesthetic Background', 'Cute Background', 'Girly Background',
      'Vintage Fashion Background', 'Editorial Background', 'Nail Art Background',
      'Haircare Background', 'Self Care Background'] },
    { letter: 'N', name: 'Food & Beverage Backgrounds', items: [
      'Food Background', 'Fruit Background', 'Vegetable Background',
      'Coffee Background', 'Tea Background', 'Chocolate Background',
      'Bakery Background', 'Restaurant Background', 'Kitchen Background',
      'Organic Food Background', 'Healthy Food Background', 'Fast Food Background',
      'Beverage Background', 'Cocktail Background', 'Spice Background'] },
    { letter: 'O', name: 'Artistic & Creative Backgrounds', items: [
      'Watercolor Background', 'Oil Painting Background', 'Acrylic Painting Background',
      'Ink Background', 'Brush Stroke Background', 'Hand Drawn Background',
      'Sketch Background', 'Artistic Paint Background', 'Abstract Painting Background',
      'Collage Background', 'Paper Cut Background', 'Cutout Background',
      'Torn Paper Background', 'Origami Background', 'Doodle Background',
      'Chalkboard Background', 'Graffiti Background', 'Pop Art Background',
      'Psychedelic Background', 'Surreal Background'] },
    { letter: 'P', name: 'Space, Galaxy & Astronomy Backgrounds', items: [
      'Galaxy Background', 'Universe Background', 'Planet Background',
      'Nebula Background', 'Starry Sky Background', 'Milky Way Background',
      'Solar System Background', 'Moon Background', 'Earth Background',
      'Cosmic Background', 'Deep Space Background', 'Astronaut Background',
      'Meteor Background', 'Space Station Background', 'Celestial Background'] },
    { letter: 'Q', name: 'Vintage, Retro & Nostalgic Backgrounds', items: [
      'Vintage Background', 'Retro Background', 'Y2K Background',
      '80s Background', '90s Background', 'Grunge Retro Background',
      'Old Paper Background', 'Antique Background', 'Retro Futuristic Background',
      'Vintage Floral Background', 'Vintage Poster Background',
      'Retro Wave Background', 'Disco Background', 'Classic Pattern Background',
      'Nostalgic Background'] },
    { letter: 'R', name: 'Architecture & Interior Backgrounds', items: [
      'Architecture Background', 'Interior Design Background',
      'Modern Interior Background', 'Luxury Interior Background',
      'Wall Background', 'Brick Wall Background', 'Cement Wall Background',
      'Tile Background', 'Floor Texture Background', 'Marble Interior Background',
      'Wooden Wall Background', 'Window Background', 'Urban Background',
      'Cityscape Background', 'Building Background'] },
    { letter: 'S', name: 'Science, Technology & Digital Backgrounds', items: [
      'Circuit Board Background', 'Computer Technology Background',
      'Programming Background', 'Coding Background', 'Blockchain Background',
      'Cryptocurrency Background', 'Fintech Background', 'Cloud Computing Background',
      'Big Data Background', 'Network Connection Background',
      'Digital Security Background', 'Quantum Computing Background',
      'Robotics Background', 'Machine Learning Background',
      'Digital Matrix Background', 'Binary Code Background', 'Server Background',
      'Microchip Background', 'Semiconductor Background', 'Innovation Background'] },
    { letter: 'T', name: 'Special Design & Print Backgrounds', items: [
      'Presentation Slide Background', 'PowerPoint Background', 'Poster Background',
      'Flyer Background', 'Brochure Background', 'Business Card Background',
      'Invitation Card Background', 'Greeting Card Background',
      'Certificate Background', 'Book Cover Background', 'Magazine Background',
      'Packaging Background', 'Label Background', 'Product Mockup Background',
      'Wallpaper Background', 'Desktop Wallpaper Background',
      'Mobile Wallpaper Background', 'YouTube Thumbnail Background',
      'Banner Background', 'Header Background'] },
  ];

  // Flatten to numbered categories: { id: 1..360, group: 'A', groupName, name }
  const categories = [];
  groups.forEach(function (g) {
    g.items.forEach(function (name) {
      categories.push({ id: categories.length + 1, group: g.letter, groupName: g.name, name: name });
    });
  });

  return { groups: groups, categories: categories, total: categories.length };
});
