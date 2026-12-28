# Gloam

Dark mode and colour themes for every website in Safari on the Mac.

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/popup-dark.png"><img src="docs/popup-light.png" width="250" alt="Gloam's toolbar popup, with a switch for the current site, fourteen themes, and brightness and contrast sliders"></picture>
  &nbsp;
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/settings-dark.png"><img src="docs/settings-light.png" width="560" alt="Gloam's settings, showing a sample page half in its original colours and half in the Harbor theme"></picture>
</p>

## What it does

- **Recolours any page** to match a theme, while keeping text readable and buttons easy to spot.
- **Ten dark and four light themes**, plus your own. Use one everywhere, or a different one per site.
- **Turns on when you want it**: with your Mac's dark mode, always, on a schedule, or only on sites you choose.
- **Leaves dark sites alone.** If a page is already dark, Gloam steps aside unless you ask it not to.
- **Looks after the details**: dark logos and icons are lightened, photos keep their colours, and PDFs go dark too.

| Shortcut | What it does |
| --- | --- |
| <kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>D</kbd> | Turn Gloam on or off for the current site |
| <kbd>⌥</kbd> <kbd>⇧</kbd> <kbd>T</kbd> | Switch to the next theme |

## Install

You need Xcode. Gloam was built and tested with macOS 27, Safari 27 and Xcode 27. The project allows macOS 15.4 and later, but older versions are untested.

```bash
git clone https://github.com/victorfrangov/gloam.git
cd gloam
./install.sh
```

The script builds Gloam, puts it in Applications and opens it. Then:

1. Click **Open Safari's Extension Settings** in Gloam's window.
2. Tick **Gloam** and choose **Always Allow on Every Website**.
3. Reload any tabs that were already open.

### Signing

**With an Apple developer certificate**, copy `app/Gloam/Local.example.xcconfig` to `app/Gloam/Local.xcconfig` and fill in your details before you run the script. Git ignores that file.

**Without one**, Gloam is signed for your Mac only, and Safari hides extensions like that by default. In Safari's settings, turn on **Show features for web developers** under Advanced, then **Allow unsigned extensions** under Developer. Safari turns the second one off again each time it quits.

## How it works

Gloam reads the rules that set colours in each of a page's stylesheets and writes a matching sheet with those colours moved into the theme. The matching sheets keep the same selectors, layers and media queries and come after the page's own, so whichever rule won before still wins.

Colours are converted in OKLab, where equal steps in lightness look equal to the eye. White paper becomes the theme's background, greys step up from it, and strong colours stay close to where they were. Colours that only the browser can know, such as `color-mix()` results, are converted by the browser itself with relative colour syntax.

## Privacy

Gloam has no server, no analytics and no account. Safari stores its settings on your Mac.

To recolour some pages, Gloam downloads its own copy of a stylesheet or picture that the page already uses. It comes from the same address, and no cookies are sent.

## Known limits

- Photos and videos keep their colours, so a video with a white background stays white.
- Pages drawn on a canvas, such as some document editors, can't be recoloured rule by rule. Turn on **Try simple mode here** in the popup, which flips the whole page instead.
- Some pages will still look wrong. You can switch any site off from the popup.

## Working on it

| Folder | What's inside |
| --- | --- |
| `extension/content/` | `engine.js` recolours pages, `main.js` decides when, `hook.js` spots styles added by scripts |
| `extension/shared/` | Themes and settings (`core.js`), colour maths (`color.js`), shared interface pieces |
| `extension/popup/`, `extension/settings/` | The two screens |
| `app/Gloam/` | The small Mac app that carries the extension |
| `tests/` | Tests that load the real extension in an off-screen WebKit window |

```bash
python3 tests/test.py                      # everything, about fifteen seconds
python3 tests/test.py https://example.com  # screenshots of real websites with Gloam on
```

The extension is plain JavaScript with no dependencies and no build step.

## Licence

Gloam is available under the [MIT licence](LICENSE).
