/**
 * Colors for a small brand tag (the pill on each campaign card), from the brand's own palette.
 *
 * Every value comes from a brand token set already in this repo; nothing here is a new color.
 * The tag is a soft brand-tinted fill, a brand-accent border, and text that must pass WCAG AA
 * (4.5:1) at badge size. Where the brand accent itself is too light to read on its soft fill,
 * the text uses a darker step from the same palette, or the theme's own text color.
 *
 * - Colaberry Training: the Cherry Red ramp in `frontend/src/colaberry/tokens/colors.css`
 *   (red-50 fill, red-500 brand cherry border, red-700 text). #FB2832 on red-50 is 3.4:1, too
 *   light for small text, so the text steps down to red-700.
 * - Every other brand: its delivery theme in `deliveryBrandThemes.ts` (accent-soft fill, accent
 *   border, accent text when it passes, otherwise the theme's `--fg`). That covers Enterprise's
 *   berry blue #2E6A86, which also resolves for advisor, trustbeforeintelligence and
 *   worldoftaxonomy.
 *
 * A brand with no theme returns null, and the caller keeps its neutral style.
 */
import { themeForBrand } from './deliveryBrandThemes';

export interface BrandTagColors {
  background: string;
  color: string;
  borderColor: string;
}

const AA_SMALL_TEXT = 4.5;

/** Per-theme overrides, where the palette has a documented darker step for text. */
const OVERRIDES: Readonly<Record<string, BrandTagColors>> = {
  training: { background: '#FFF0F1', color: '#C20E1E', borderColor: '#FB2832' },
};

function channel(hex: string, offset: number): number {
  const v = parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG contrast ratio between two #RRGGBB colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The tag colors for a brand's `default_theme_key`, or null to keep the neutral style. */
export function brandTagColors(themeKey: string | null | undefined): BrandTagColors | null {
  if (!themeKey) return null;
  if (OVERRIDES[themeKey]) return OVERRIDES[themeKey];
  const theme = themeForBrand(themeKey);
  if (!theme) return null;
  const background = theme['--accent-soft'];
  const accent = theme['--accent'];
  const color = contrastRatio(accent, background) >= AA_SMALL_TEXT ? accent : theme['--fg'];
  return { background, color, borderColor: accent };
}
