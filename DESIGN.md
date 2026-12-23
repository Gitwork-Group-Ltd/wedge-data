# Wedge: DESIGN.md

> The golden rules for anything designed or built in the Wedge name: product UI, marketing pages, emails, decks and social. Version 1.0, generated 2026-06-09 from Wedge's design tokens in Foundry by Gitwork. When this file and anything else disagree, this file wins.

**Brand:** A confident, premium golf app — deep fairway green, clean type, sport-grade clarity.

## How to use this file (people and AI assistants)

Put this file at the root of the repo (or in the assistant's project instructions) and treat it as a hard constraint, not a suggestion.

- **MUST** means always. **NEVER** means not once, not even to make a layout work.
- Use only the values in the tables below. If a design needs something that isn't here (a new colour, a new size, a new radius), **stop and ask**; do not invent one, approximate one or pull one from a framework default.
- Reference tokens through the CSS custom properties in [CSS variables](#css-variables), never as raw values scattered through the code.
- Before finishing any piece of work, run the [checklist](#before-you-ship) at the end of this file.

## The golden rules

1. **Colour:** use only the 27 colours in the palette below. NEVER introduce a new hex, a tint, or a framework palette colour (no default Tailwind `blue-500`, no `#000`/`#fff` unless they are listed).
2. **Lead colour:** Augusta Green (`#01623F`) is the brand's lead colour. Use it for: Core brand green. Primary buttons, key surfaces, links, active states (green-500).
3. **Type:** use only `Clash Display`, `SF Pro`. Clash Display for display and headings, SF Pro for body. Fallback stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`. NEVER add another typeface.
4. **Type sizes:** only the sizes in the type scale (`24px`, `20px`, `17px`, `14px`, `12px`, `10px`, `16px`, `11px`), each with its own weight and line height. NEVER set an in-between size.
5. **Spacing:** every margin, padding and gap comes from the 4px spacing scale (`4px`, `8px`, `12px`, `16px`, `24px`, `32px`). NEVER use an off-scale value like 13px or 22px.
6. **Corners:** only the radii listed (lg `15px`, md `8px`, sm `4px`, full `9999px`). Keep one radius per component type across a screen.
7. **Elevation:** only the listed 2 shadows. NEVER hand-roll a box-shadow.
8. **Buttons:** only the 4 button variants below, each on the surfaces it lists. NEVER restyle a button ad hoc.
9. **Contrast:** text MUST meet WCAG 2.2 AA (4.5:1 body, 3:1 large text and UI). If a palette pairing fails, use another listed pairing; NEVER lighten or darken a colour to fix it.
10. **Logo:** follow the logo rules below exactly. NEVER recolour, stretch, rotate, outline, add effects to or redraw the logo.
11. **Voice:** all copy follows the brand line above.

## Colour

### Primary

| Name | Hex | Role | Use it for |
| --- | --- | --- | --- |
| Augusta Green | `#01623F` | primary | Core brand green. Primary buttons, key surfaces, links, active states (green-500). |
| Fairway Light | `#C6EB43` | accent | Bright lime accent for highlights, data viz and energetic moments. |
| Sky Fade | `#7BB5D6` | accent | Soft blue accent — weather, wind and secondary data states. |
| Green 600 | `#015939` | primary-hover | Primary button hover. |
| Green 700 | `#01462D` | primary-dark | Darker green for emphasis and pressed accents. |
| Green 800 | `#013623` | primary-pressed | Primary button pressed/active state. |
| Deep Rough | `#012A1E` | primary-darkest | Deepest green — dark backgrounds and high-contrast surfaces. |

### Secondary

| Name | Hex | Role | Use it for |
| --- | --- | --- | --- |
| Green 400 | `#348165` | tint | Mid green tint for fills and secondary UI. |
| Green 200 | `#8AB7A7` | tint | Muted green for subtle fills and dividers. |
| Green 50 | `#E6EFEC` | tint | Lightest green wash for backgrounds and selected rows. |
| Clay Tee (Red 500) | `#C44133` | danger | Error and destructive actions. Danger buttons (red-500). |
| Red 600 | `#B23B2E` | danger-hover | Danger button hover. |
| Red 700 | `#8B2E24` | danger-pressed | Danger button pressed. |
| Red 800 | `#6C241C` | danger-dark | Deepest red for emphasis. |
| Red 300 | `#D78076` | danger-tint | Soft red for error backgrounds and subtle warnings. |

### Neutrals

| Name | Hex | Role | Use it for |
| --- | --- | --- | --- |
| Clubhouse White | `#FFFFFF` | surface | Primary background and text on dark surfaces. |
| Grey 50 (Ball Marker Grey) | `#F6F6F6` | surface-alt | Subtle background, hover fills, cards. |
| Grey 100 | `#D4D4D4` | border | Borders, dividers, disabled button fill. |
| Divot Grey | `#CCCCCC` | border | Named neutral for hairlines and separators. |
| Grey 200 | `#C0C0C0` | border | Input borders and stronger dividers. |
| Grey 300 | `#A3A3A3` | muted | Placeholder text, disabled text, default input border. |
| Caddie Grey | `#999999` | muted | Named secondary text grey. |
| Grey 400 | `#919191` | muted | Secondary text and icons. |
| Grey 500 | `#757575` | text-secondary | Secondary body text. |
| Grey 900 | `#313131` | text | Near-black body text. |
| Black | `#1F1F1F` | text | Primary text colour (typography Black). |
| True Black | `#000000` | text-strong | Maximum-contrast text and pure black surfaces. |

## Typography

- **Display / headings:** Clash Display
- **Body:** SF Pro
- **Fallback stack:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif`

| Role | Font | Weight | Size | Line height | Letter spacing | Case | Use it for |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Clash Display | 600 | 24px | 1 | 0.03em | uppercase | Page titles and hero headings. |
| H2 | Clash Display | 600 | 20px | 1 | 0.01em | uppercase | Section headings. |
| H3 | Clash Display | 600 | 17px | 0.97 | 0.06em | uppercase | Subsection headings, card titles. |
| H4 | Clash Display | 600 | 14px | 1 | 0.07em | uppercase | Small headings and labels. |
| H5 | Clash Display | 600 | 12px | 1 | 0.07em | uppercase | Overline labels and eyebrows. |
| H6 | Clash Display | 600 | 10px | 1 | 0.06em | uppercase | Micro labels and tags. |
| Body L | SF Pro | 400 | 16px | 1.4 | -0.04em | — | Lead paragraph and emphasised body. |
| Body M | SF Pro | 400 | 14px | 1.4 | 0 | — | Default body text. |
| Body S | SF Pro | 400 | 12px | 1.4 | 0 | — | Secondary and supporting text. |
| Body XS | SF Pro | 510 | 10px | 1.4 | 0 | — | Fine print, metadata, captions in dense UI. |
| Button | Clash Display | 600 | 12px | 1 | 0.01em | uppercase | All button labels. |
| Caption | Aktiv Grotesk | 400 | 11px | 1 | -0.005em | — | Captions and image credits. |

Use each role for what it says. NEVER use a display size for body copy or fake a heading with bold body text.

## Spacing

Base unit: **4px**. Every space is one of these steps:

| Token | Value |
| --- | --- |
| `1` | 4px |
| `2` | 8px |
| `3` | 12px |
| `4` | 16px |
| `6` | 24px |
| `8` | 32px |

The smallest gap is 4px. Tap targets MUST be at least 44×44px whatever the spacing around them.

## Corner radius

| Token | Value |
| --- | --- |
| `lg` | 15px |
| `md` | 8px |
| `sm` | 4px |
| `full` | 9999px |

## Elevation (shadows)

| Name | CSS | Use it for |
| --- | --- | --- |
| card | `0px 4px 16px 0px rgba(1, 42, 30, 0.08)` | Elevated cards and the Player Rank Card. |
| footer-inset | `inset 0px 1px 0px 0px rgba(112, 112, 112, 0.25)` | Top hairline on footers and bars. |

## Components

### Buttons

| Variant | Class | Background | Text | Border | Hover | Surfaces | Use it for |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Primary | — | `#01623F` | `#FFFFFF` | — | `#015939` | light, dark, gradient | Primary user flows and paths to purchase. Pressed: #013623. Disabled: #D4D4D4 fill, #A3A3A3 text. |
| Secondary | — | `#FFFFFF` | `#01623F` | `1px solid #01623F` | `#F6F6F6` | light | Directs users to more information/content, away from primary flows. Outline style. |
| Tertiary / Link | — | `transparent` | `#01623F` | — | — | light, dark | Low-priority links such as 'read more'. Underlined text, no fill. |
| Danger | — | `#C44133` | `#FFFFFF` | — | `#B23B2E` | light, dark | Destructive actions. Pressed: #8B2E24. Disabled: #D4D4D4 fill, #A3A3A3 text. |

One primary button per view. Every button MUST have a visible focus state and a disabled state.

### Inputs

| State | Border | Focus ring | Background | Text | Note |
| --- | --- | --- | --- | --- | --- |
| default | `1px solid #A3A3A3` | — | `#FFFFFF` | `#1F1F1F` | Placeholder text uses Grey 300 (#A3A3A3). |
| focus | `1px solid #01623F` | `0 0 0 3px rgba(1, 98, 63, 0.2)` | `#FFFFFF` | `#1F1F1F` | — |
| error | `1px solid #C44133` | — | `#FFFFFF` | `#1F1F1F` | Error helper text uses Red 500 (#C44133). |
| disabled | `1px solid #D4D4D4` | — | `#F6F6F6` | `#A3A3A3` | — |

Every input has a visible label (placeholders are not labels) and shows its error in words, not colour alone.

### Badges

| Label | Group | Background | Text | Border |
| --- | --- | --- | --- | --- |
| Success | status | `#E6EFEC` | `#01623F` | — |
| Error | status | `#D78076` | `#6C241C` | — |
| Neutral | status | `#F6F6F6` | `#757575` | — |

### Alerts

| Alert | Background | Text | Border | Use it for |
| --- | --- | --- | --- | --- |
| overlay-scrim | `rgba(41, 41, 58, 0.23)` | `#FFFFFF` | — | Dimming overlay behind sheets, alerts and modals. |

## Logo

- Give the logo clear space on every side so nothing crowds it.
- Place the logo on a background with strong contrast so it stays legible.
- On dark surfaces, use the white.
- On light surfaces, use the green.

| On this surface | Use |
| --- | --- |
| dark | white |
| light | green |

The Wedge wordmark sits in white on Augusta Green (and dark) surfaces, and in Augusta Green on light surfaces. Minimum sizes and clear space were not documented on the foundation pages.

## Do and don't

**Do**

- Lead with augusta green, the primary colour.
- Use Clash Display for headings and numbers.
- Keep the standard corner radius across a screen.
- Give the logo clear space and strong contrast.
- Keep to the spacing scale so screens stay uncrowded.

**Don't**

- Do not recolour, stretch or add effects to the logo.
- Do not introduce colours from outside the palette.
- Do not mix in typefaces other than Clash Display and SF Pro.
- Do not drop text below AA contrast.
- Do not crowd screens by breaking the spacing scale.

## CSS variables

Paste this once into the global stylesheet, then use `var(--…)` everywhere. These names are the contract between design and code.

```css
:root {
  /* Brand */
  --colour-augusta-green: #01623F;
  --colour-fairway-light: #C6EB43;
  --colour-sky-fade: #7BB5D6;
  --colour-deep-rough: #012A1E;

  /* Green scale */
  --green-50: #E6EFEC;
  --green-200: #8AB7A7;
  --green-400: #348165;
  --green-500: #01623F;
  --green-600: #015939;
  --green-700: #01462D;
  --green-800: #013623;

  /* Red / danger scale */
  --red-300: #D78076;
  --red-500: #C44133;
  --red-600: #B23B2E;
  --red-700: #8B2E24;
  --red-800: #6C241C;

  /* Neutrals */
  --white: #FFFFFF;
  --grey-50: #F6F6F6;
  --grey-100: #D4D4D4;
  --grey-200: #C0C0C0;
  --grey-300: #A3A3A3;
  --grey-400: #919191;
  --grey-500: #757575;
  --grey-900: #313131;
  --black: #1F1F1F;
  --true-black: #000000;
  --divot-grey: #CCCCCC;
  --caddie-grey: #999999;

  /* Typography */
  --font-display: "Clash Display", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-body: "SF Pro", -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
  --font-caption: "Aktiv Grotesk", -apple-system, sans-serif;
  --weight-display: 600;
  --weight-body: 400;

  --text-h1: 24px;
  --text-h2: 20px;
  --text-h3: 17px;
  --text-h4: 14px;
  --text-h5: 12px;
  --text-h6: 10px;
  --text-body-l: 16px;
  --text-body-m: 14px;
  --text-body-s: 12px;
  --text-body-xs: 10px;
  --text-button: 12px;
  --text-caption: 11px;

  /* Spacing */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-6: 24px;
  --space-8: 32px;

  /* Radius */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 15px;
  --radius-full: 9999px;

  /* Elevation */
  --shadow-card: 0px 4px 16px 0px rgba(1, 42, 30, 0.08);
  --shadow-footer-inset: inset 0px 1px 0px 0px rgba(112, 112, 112, 0.25);

  /* Icon sizing */
  --icon-lg: 24px;
}
```

## Still to confirm

These groups were read from the source with less than full confidence. Use them as written, and flag anything that looks wrong rather than correcting it yourself:

- **alerts:** medium confidence
- **badges:** low confidence
- **inputs:** medium confidence
- **radius:** medium confidence
- **shadows:** low confidence
- **spacing:** medium confidence
- **logoRules:** medium confidence

## Before you ship

- [ ] Every colour is a palette token (search the diff for raw hex values).
- [ ] Only Clash Display, SF Pro appear, at type-scale sizes.
- [ ] Every space is on the spacing scale.
- [ ] Corners use the listed radii, one per component type.
- [ ] Buttons are listed variants, one primary per view, with focus and disabled states.
- [ ] Text passes WCAG 2.2 AA contrast; nothing relies on colour alone.
- [ ] It works at 390px wide with no sideways scroll, and every tap target is at least 44×44px.
- [ ] The logo has its clear space and is the right version for the surface.
- [ ] Anything not covered here was asked about, not invented.
