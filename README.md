# Machar Laser

A small browser game: zap the mosquito with laser beams before its buzz runs out and it bites the sleeper.
Plain HTML + CSS + JavaScript on a canvas, with no build step.

**Play:** open `index.html` through any static web server (for example `python -m http.server`), not straight from disk.

## Controls
- **Mouse:** aim with the pointer, click to fire.
- **Touch:** drag to aim, release to fire (a quick tap also fires).
- **Esc / P:** pause.

## Customising (all in `characters.js`)
- **Characters:** add a folder `assets/characters/<id>/` with `face.png` and `voice.mp3`, then add `{ id: '<id>', name: 'Name' }` to the list.
- **Mosquito sound:** `MACHAR_BUZZ_SOUNDS`.
- **Body style:** `MACHAR_BODY = 'stick'` or `'blanket'`.
- **Laser origin:** `MACHAR_LASER_ORIGIN = 'eyes' | 'mouth' | 'chest' | 'hands' | 'tummy' | 'feet'`, or a point such as `{ x: 250, y: 132 }`.
