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
- The homepage lies under water: a small wave simulation on the GPU (`POND` and `flow`) bends the map and the
  headline. The lens, the pointer, clicks and random raindrops make the waves. It is off with reduced motion.
- `design: panes` in the front matter gives a post one pane of glass per section, and `scene` picks its header:
  `wipe` (a glass rod between August's grid and the current map), `gate` (a sheet of glass that breaks
  and mends) or `fog` (August's grid behind a rainy window that can be wiped). `wipe` and `gate` draw
  their titles in `drawWipe` and `drawGate`, so those two belong to their posts. `fog` works with any title.
  A post with neither field gets the plain layout.
- `assets/data/plan.json` holds the solver plan and verifier results on the homepage. It comes from
  `tools/export_plan.py`, which runs AegisOps itself on the Lucknow exercise.
- `tools/render_map.py` makes the map images from the OSM extract in the AegisOps repository.

The city is painted once into a texture at load and only sampled after that. Mouse-wheel scrolling runs in
the same frame as the drawing (`smoothWheel`), so the glass does not trail behind the text.

On touch screens the canvas scrolls with the page (`OVER`), so the drawing cannot trail behind a finger. On a slow
device the page first draws fewer pixels, then drops the water, and remembers that for the visit.

Preview locally with `jekyll serve`. The page loads its images and data over HTTP, so opening the
built files from disk shows only the fallback.
