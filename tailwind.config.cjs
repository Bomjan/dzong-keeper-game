module.exports = {
  content: ['./web/**/*.html', './web/js/**/*.js', './web/js/**/*.mjs'],
  theme: {
    extend: {
      fontFamily: {cinzel: ['Cinzel', 'serif'], sans: ['Inter', 'sans-serif']},
      opacity: {85: '.85'},
      colors: {
        dzong: {
          bg: '#0F0B09', card: '#1F1510', border: '#7A5229',
          gold: '#E5B150', goldHover: '#F7C96B', darkRed: '#4A1512',
          greenMap: '#1A291A', pathColor: '#4A3B32',
        },
      },
    },
  },
};
