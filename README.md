# AegisOps AI engineering blog

Source for https://avnish1505.github.io/aegisops-ai-blog/, built by GitHub Pages with Jekyll.
The code it writes about is at https://github.com/Avnish1505/aegisops-ai.

Posts live in `_posts/` as `YYYY-MM-DD-slug.md` and are served at `/slug/`. Each needs `title`,
`date` and a one-sentence `description` in its front matter; the homepage lists posts newest
first. A post that no longer describes the current system gets an `archived:` note in its front
matter, which the layout shows above the text.

## Design

The page is a map of Lucknow under glass. `assets/js/glass.js` draws the city in one WebGL2 canvas
from four OpenStreetMap-derived images in `assets/map/`, coloured like a false-colour infrared
image, and bends it under every element marked `data-glass`. The round lens on the homepage shows a
plain map and the verified numbers. Without WebGL2 the page uses `assets/map/still.webp` and CSS panes.

- `assets/css/glass.css`: all styles. `assets/js/home.js`: the homepage. `assets/js/post.js`: posts.
- A post can set `map: "x,y"` (0 to 1) in its front matter to choose the part of the city behind its title.
- `design: panes` in the front matter gives a post the August-to-now header and one pane per section,
  as in "What changed after Phase 3". The header's title and `assets/data/august.json` belong to that
  post, so another post that wants this design needs its own drawing in `drawWipe`.
- `assets/data/plan.json` holds the solver plan and verifier results on the homepage. It comes from
  `tools/export_plan.py`, which runs AegisOps itself on the Lucknow exercise.
- `tools/render_map.py` makes the map images from the OSM extract in the AegisOps repository.

The city is painted once into a texture at load and only sampled after that. Mouse-wheel scrolling runs in
the same frame as the drawing (`smoothWheel`), so the glass does not trail behind the text.

Preview locally with `jekyll serve`. The page loads its images and data over HTTP, so opening the
built files from disk shows only the fallback.
