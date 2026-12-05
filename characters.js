/*
 * Machar Laser – character config.
 *
 * To add a character:
 *   1. Create a folder  assets/characters/<id>/
 *   2. Drop in  face.png  (a face photo, ideally square; it is cropped to a circle)
 *      and      voice.mp3 (the reaction line played when a mosquito is killed)
 *   3. Add  { id: '<id>', name: 'Their Name' }  to the list below.
 *
 * faceImage / voiceClip are optional; when left out they default to
 *   assets/characters/<id>/face.png  and  assets/characters/<id>/voice.mp3
 * The three placeholder characters below point at .wav files explicitly.
 */
window.MACHAR_CHARACTERS = [
  { id: 'amitabh', name: 'Amitabh' },   // uses assets/characters/amitabh/face.png + voice.mp3
  { id: 'chacha', name: 'Chacha', faceImage: 'assets/characters/chacha/face.png', voiceClip: 'assets/characters/chacha/voice.wav' },
  { id: 'baji', name: 'Baji', faceImage: 'assets/characters/baji/face.png', voiceClip: 'assets/characters/baji/voice.wav' },
  { id: 'pappu', name: 'Pappu', faceImage: 'assets/characters/pappu/face.png', voiceClip: 'assets/characters/pappu/voice.wav' },
];

/*
 * Mosquito buzz clips (one is picked at random per mosquito).
 * A mosquito stays exactly as long as its buzz. Short clips are looped a whole
 * number of times so a visit lasts roughly 6–10 s and always ends at the clip's end.
 */
window.MACHAR_BUZZ_SOUNDS = ['assets/sounds/mosquito.mp3'];

/* Body: 'stick' = full stick figure lying on the bed, 'blanket' = covered by a blanket. */
window.MACHAR_BODY = 'stick';

/*
 * Where the laser fires from:
 *   'eyes' | 'mouth' | 'chest' | 'hands' | 'tummy' | 'feet'
 * or your own point on the bed drawing's 420 x 230 grid, e.g. { x: 200, y: 131 }
 * (head ~ 90,108 · shoulder 128,132 · chest 160,130 · tummy 212,132 · hip 244,135 · feet ~ 390,120)
 */
window.MACHAR_LASER_ORIGIN = { x: 250, y: 132 };

/* Voice used by the "Use my photo" character. */
window.MACHAR_DEFAULT_VOICE = 'assets/sounds/default-voice.wav';
