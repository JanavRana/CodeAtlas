/**
 * Inline PostCSS plugin converting Tailwind rem units into fixed 16px-scale px
 * so sizes inside the Shadow DOM never depend on GitHub's <html> font-size.
 */
const remToPxPlugin = () => ({
  postcssPlugin: 'codeatlas-rem-to-px',
  Declaration(decl) {
    if (decl.value && decl.value.includes('rem')) {
      decl.value = decl.value.replace(/(-?\d*\.?\d+)rem\b/g, (_, num) => {
        const px = Number.parseFloat(num) * 16;
        return `${Number.isInteger(px) ? px : Number(px.toFixed(3))}px`;
      });
    }
  },
});
remToPxPlugin.postcss = true;

module.exports = {
  plugins: [
    require('tailwindcss'),
    require('autoprefixer'),
    remToPxPlugin(),
  ],
};
