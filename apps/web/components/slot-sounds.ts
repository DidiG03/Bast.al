/**
 * The casino's sounds (the slot's and the roulette wheel's), made in the browser with Web Audio: no sound
 * files, so there's nothing to license or download. The one exception is a game's background music
 * (Sweet Bonanza 2500's), a track loaded once and looped with `startMusic()`, and a game's own recorded effects
 * (`sample()`). They play at the
 * phone's own volume (a page can't read or change it), and on an iPhone with
 * the silent switch on, the browser keeps them silent. Players can also turn
 * them off in the game; that's remembered on this device.
 *
 * Browsers only allow sound after the Player has tapped something, so
 * `unlock()` is called from the Start button before anything plays.
 */

const STORAGE_KEY = "bastal-slot-sound";

let audio: AudioContext | null = null;
let master: GainNode | null = null;
/** A silent loop started on the tap, so the browser doesn't put the audio to sleep before the server answers. */
let keepAlive: AudioBufferSourceNode | null = null;
let ticking: ReturnType<typeof setInterval> | null = null;
/** Stops the ticking if a landing is missed; cleared with it, so an earlier spin's never cuts a later one short. */
let tickingLimit: ReturnType<typeof setTimeout> | null = null;
/** Double or nothing's beat while the card flashes, and its safety stop. */
let gambleBeat: ReturnType<typeof setInterval> | null = null;
let gambleBeatLimit: ReturnType<typeof setTimeout> | null = null;
let on = readSetting();
/**
 * Which slot sounds the reels make: "classic" is Sizzling Hot's old electronic fruit machine (a quick run of
 * notes while the reels roll, a stepped "dun" as each lands, credits counting up in rising ticks); "standard" is
 * everything else's.
 */
let voice: "standard" | "classic" = "standard";

function readSetting(): boolean {
  try {
    return typeof window === "undefined" || window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * The audio graph, once the Player has tapped. A suspended or interrupted context (the phone
 * ducked the audio, or the tab was in the background) still counts: the note is scheduled and
 * resume() is kicked, so it plays when the graph wakes up. Dropping those notes is what made
 * the speaker stay on while the table went quiet.
 */
function ready(): { ctx: AudioContext; out: GainNode } | null {
  if (!on || !audio || !master || audio.state === "closed") return null;
  if (audio.state !== "running") void audio.resume().catch(() => undefined);
  return { ctx: audio, out: master };
}

/** One note: a pitch (optionally sliding), with a quick attack and a decay. */
function tone(freq: number, at: number, length: number, options: { type?: OscillatorType; gain?: number; slideTo?: number } = {}) {
  const sound = ready();
  if (!sound) return;
  try {
    const { ctx, out } = sound;
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = options.type ?? "square";
    osc.frequency.setValueAtTime(freq, start);
    if (options.slideTo && options.slideTo > 0) osc.frequency.exponentialRampToValueAtTime(options.slideTo, start + length);
    const peak = options.gain ?? 0.2;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), start + Math.min(0.008, length * 0.4));
    env.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(length, 0.02));
    osc.connect(env).connect(out);
    osc.start(start);
    osc.stop(start + length + 0.02);
  } catch {
    // A note the browser won't schedule is skipped. It must not fail the round.
  }
}

/** A burst of filtered noise: clicks, thunks and swishes. */
function noise(at: number, length: number, options: { gain?: number; filter?: BiquadFilterType; freq?: number; sweepTo?: number } = {}) {
  const sound = ready();
  if (!sound) return;
  try {
    const { ctx, out } = sound;
    const start = ctx.currentTime + at;
    const samples = Math.max(1, Math.floor(ctx.sampleRate * length));
    const buffer = ctx.createBuffer(1, samples, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < samples; i += 1) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = options.filter ?? "bandpass";
    const freq = Math.max(1, options.freq ?? 1200);
    filter.frequency.setValueAtTime(freq, start);
    if (options.sweepTo && options.sweepTo > 0) filter.frequency.exponentialRampToValueAtTime(options.sweepTo, start + length);
    const env = ctx.createGain();
    env.gain.setValueAtTime(Math.max(options.gain ?? 0.2, 0.0002), start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(length, 0.02));
    source.connect(filter).connect(env).connect(out);
    source.start(start);
  } catch {
    // Same as a note: skip it, leave the round alone.
  }
}

function release() {
  try {
    keepAlive?.stop();
  } catch {
    // Already stopped.
  }
  keepAlive = null;
}

/** Background music: the track a game asked for, its decoded audio, and what's playing it now. */
const MUSIC_VOLUME = 0.55;
let musicUrl: string | null = null;
/** Where the track loops, in seconds, when it's an exact loop: the encoder pads the file's end, so its length isn't. */
/** Where the seamless loop starts in the track, and its exact length, in seconds; none plays the whole file. */
let musicLoop: { start: number; length?: number } = { start: 0 };
let musicSource: AudioBufferSourceNode | null = null;
let musicGain: GainNode | null = null;
const musicBuffers = new Map<string, Promise<AudioBuffer | null>>();

function loadBuffer(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  let pending = musicBuffers.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(String(response.status)))))
      .then((data) => new Promise<AudioBuffer>((resolve, reject) => ctx.decodeAudioData(data, resolve, reject)))
      .catch(() => {
        // A track that won't load is skipped (and tried again next time); the game plays on without it.
        musicBuffers.delete(url);
        return null;
      });
    musicBuffers.set(url, pending);
  }
  return pending;
}

function stopMusicNow() {
  const source = musicSource;
  const gain = musicGain;
  musicSource = null;
  musicGain = null;
  if (!source || !gain || !audio) return;
  try {
    // A short fade, so it doesn't stop with a click.
    const now = audio.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + 0.25);
    source.stop(now + 0.3);
  } catch {
    // Already stopped.
  }
}

/** Plays the wanted track on a seamless loop, if sound is on and the page is showing. */
async function playMusic() {
  const url = musicUrl;
  const sound = ready();
  if (!url || !sound || musicSource || (typeof document !== "undefined" && document.hidden)) return;
  const buffer = await loadBuffer(sound.ctx, url);
  // Things may have changed while it loaded: another track, sound off, or it's already started.
  if (!buffer || musicUrl !== url || musicSource || !ready() || document.hidden) return;
  try {
    const { ctx, out } = sound;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const { start, length } = musicLoop;
    if (length !== undefined && start + length <= buffer.duration) {
      source.loopStart = start;
      source.loopEnd = start + length;
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(MUSIC_VOLUME, ctx.currentTime + 1.2);
    source.connect(gain).connect(out);
    source.start(0, length !== undefined ? start : 0);
    musicSource = source;
    musicGain = gain;
  } catch {
    // The browser wouldn't start it; the next tap tries again.
  }
}

/** Taps and keys that wake the audio, if the browser held it back until the Player touched the page. */
const WAKE_EVENTS = ["pointerdown", "touchend", "keydown"] as const;
let wakeListening = false;

function stopWaking() {
  if (!wakeListening || typeof document === "undefined") return;
  wakeListening = false;
  for (const type of WAKE_EVENTS) document.removeEventListener(type, wake, { capture: true });
}

function wake() {
  slotSound.unlock();
  if (audio?.state === "running") stopWaking();
}

if (typeof document !== "undefined") {
  // Quiet while the tab is in the background; back when it's showing again.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopMusicNow();
    else void playMusic();
  });
}

export const slotSound = {
  get on() {
    return on;
  },

  /** Turns sound on or off, and remembers it on this device. */
  setOn(next: boolean) {
    on = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "on" : "off");
    } catch {
      // Private browsing: it just isn't remembered.
    }
    if (!next) {
      this.stopTicking();
      stopMusicNow();
      release();
    } else this.unlock();
  },

  /** The slot's sound set; a game sets it while it's open and puts it back when it closes. */
  setVoice(next: "standard" | "classic") {
    voice = next;
  },

  /** Call from a tap: browsers only start sound after the Player has touched the page. */
  unlock() {
    if (!on || typeof window === "undefined") return;
    try {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      if (!audio || audio.state === "closed") {
        release();
        audio = new Context();
        master = audio.createGain();
        master.gain.value = 0.5;
        master.connect(audio.destination);
      }
    } catch {
      audio = null;
      master = null;
      return;
    }
    if (!audio || !master) return;
    // "interrupted" is the phone taking the audio away. It is not "suspended", and it stays
    // silent until resume() runs inside a tap.
    if (audio.state !== "running") void audio.resume().catch(() => undefined);
    try {
      if (!keepAlive) {
        const buffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
        const source = audio.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.connect(master);
        source.start();
        keepAlive = source;
      }
    } catch {
      // The context is still there. The coin or the blast plays when the round answers.
    }
    void playMusic();
  },

  /**
   * A game's background music, looped while the game is open. It starts as the game opens, follows the
   * sound switch, and goes quiet in a background tab. `loopSeconds` is the loop's exact length, for a track
   * cut to loop seamlessly, and `loopStart` where in the file it begins (a track can carry a little of the
   * loop's end before it and of its start after it, so the loop holds even if a browser decodes the file
   * a few milliseconds early or late).
   */
  startMusic(url: string, loopSeconds?: number, loopStart = 0) {
    if (musicUrl !== url) stopMusicNow();
    musicUrl = url;
    musicLoop = { start: loopStart, length: loopSeconds };
    // Straight away: the browser allows it once the Player has used the site (opening the game from the
    // lobby counts). If it doesn't (the game's address opened directly), the audio waits, suspended, and
    // the first tap or key press anywhere on the page wakes it.
    this.unlock();
    if (typeof document !== "undefined" && !wakeListening) {
      wakeListening = true;
      for (const type of WAKE_EVENTS) document.addEventListener(type, wake, { capture: true, passive: true });
    }
  },

  /** Fetches a recorded sound ahead of time, so the first `sample()` of it plays on cue. */
  preload(url: string) {
    const sound = ready();
    if (sound) void loadBuffer(sound.ctx, url);
  },

  /** A recorded sound, played once (Sweet Bonanza 2500's burst). Skipped if sound is off or it hasn't loaded. */
  sample(url: string, volume = 0.9) {
    const sound = ready();
    if (!sound) return;
    void loadBuffer(sound.ctx, url).then((buffer) => {
      const now = ready();
      if (!buffer || !now) return;
      try {
        const source = now.ctx.createBufferSource();
        source.buffer = buffer;
        const gain = now.ctx.createGain();
        gain.gain.value = volume;
        source.connect(gain).connect(now.out);
        source.start();
      } catch {
        // A sound the browser won't start is skipped; the round goes on.
      }
    });
  },

  /**
   * A recorded sound that can be cut short: plays it once (or, given a loop, round that loop) and returns a
   * stop that fades it out at once.
   * A stop before it has loaded means it never starts.
   */
  startSample(url: string, volume = 0.9, loop?: { start: number; length: number }): () => void {
    let stopped = false;
    let playing: { source: AudioBufferSourceNode; gain: GainNode; ctx: AudioContext } | null = null;
    const sound = ready();
    if (sound) {
      void loadBuffer(sound.ctx, url).then((buffer) => {
        const now = ready();
        if (stopped || !buffer || !now) return;
        try {
          const source = now.ctx.createBufferSource();
          source.buffer = buffer;
          // A sound with a loop in it: it plays up to the loop's end, then round the loop until it's stopped.
          if (loop && loop.start + loop.length <= buffer.duration) {
            source.loop = true;
            source.loopStart = loop.start;
            source.loopEnd = loop.start + loop.length;
          }
          const gain = now.ctx.createGain();
          gain.gain.value = volume;
          source.connect(gain).connect(now.out);
          source.start();
          playing = { source, gain, ctx: now.ctx };
          source.onended = () => {
            playing = null;
          };
        } catch {
          // A sound the browser won't start is skipped; the round goes on.
        }
      });
    }
    return () => {
      stopped = true;
      const current = playing;
      playing = null;
      if (!current) return;
      try {
        // A quick fade, so it doesn't stop with a click.
        const at = current.ctx.currentTime;
        current.gain.gain.cancelScheduledValues(at);
        current.gain.gain.setValueAtTime(current.gain.gain.value, at);
        current.gain.gain.linearRampToValueAtTime(0, at + 0.06);
        current.source.stop(at + 0.08);
      } catch {
        // Already over.
      }
    };
  },

  /** Stops the background music: the game is closing. */
  stopMusic() {
    musicUrl = null;
    stopMusicNow();
    stopWaking();
  },

  /** A small button press. */
  click() {
    tone(1400, 0, 0.04, { type: "triangle", gain: 0.12 });
  },

  /** The lever: a click and a short rising whoosh as the reels set off. */
  spinStart() {
    if (voice === "classic") {
      // Two quick electronic blips.
      tone(1047, 0, 0.05, { type: "square", gain: 0.06 });
      tone(1568, 0.045, 0.07, { type: "square", gain: 0.05 });
      return;
    }
    noise(0, 0.05, { freq: 2500, gain: 0.25 });
    noise(0.02, 0.28, { filter: "bandpass", freq: 300, sweepTo: 1800, gain: 0.12 });
  },

  /** The reels running: a fast mechanical tick until they've all landed. */
  startTicking() {
    this.stopTicking();
    if (!ready()) return;
    if (voice === "classic") {
      // A quick rolling run of soft notes, round and round, with a faint tick under each.
      const run = [523, 659, 784, 659];
      let step = 0;
      ticking = setInterval(() => {
        tone(run[step % run.length], 0, 0.04, { type: "triangle", gain: 0.04 });
        noise(0, 0.012, { filter: "highpass", freq: 4200, gain: 0.03 });
        step += 1;
      }, 55);
    } else {
      ticking = setInterval(() => noise(0, 0.018, { filter: "highpass", freq: 3200, gain: 0.07 }), 62);
    }
    // Never tick forever if a landing is missed.
    tickingLimit = setTimeout(() => this.stopTicking(), 9000);
  },

  stopTicking() {
    if (ticking) clearInterval(ticking);
    if (tickingLimit) clearTimeout(tickingLimit);
    ticking = null;
    tickingLimit = null;
  },

  /** A reel landing: a low thunk, a little higher for each reel to the right. */
  reelStop(reel: number) {
    if (voice === "classic") {
      // A deep "dun", one step up the scale for each reel to the right, on a soft thud.
      const notes = [196, 220, 262, 294, 330, 392];
      tone(notes[Math.min(reel, notes.length - 1)], 0, 0.18, { type: "triangle", gain: 0.3 });
      tone(110, 0, 0.1, { type: "sine", gain: 0.22, slideTo: 60 });
      return;
    }
    tone(150 + reel * 12, 0, 0.12, { type: "sine", gain: 0.35, slideTo: 70 });
    noise(0, 0.04, { freq: 900, gain: 0.15 });
  },

  /** A star landing. */
  star(reel: number) {
    const base = 880 * 2 ** (reel / 12);
    tone(base, 0, 0.35, { type: "triangle", gain: 0.16 });
    tone(base * 1.5, 0.05, 0.4, { type: "triangle", gain: 0.1 });
  },

  /** A win: a rising jingle; a big win gets a longer fanfare. */
  win(big: boolean) {
    if (voice === "classic") {
      // A short chip-tune fanfare; a big win runs on higher and holds the last note.
      const run = big ? [784, 988, 1175, 1568, 1175, 1568, 1976, 2349] : [1047, 1319, 1568, 2093];
      run.forEach((freq, index) => tone(freq, index * 0.07, 0.1, { type: "square", gain: 0.07 }));
      if (big) tone(2349, run.length * 0.07, 0.5, { type: "square", gain: 0.06 });
      return;
    }
    const notes = big ? [523, 659, 784, 1047, 784, 1047, 1319, 1568] : [659, 784, 1047, 1319];
    notes.forEach((freq, index) => tone(freq, index * (big ? 0.11 : 0.08), big ? 0.22 : 0.16, { type: "square", gain: 0.11 }));
    if (big) tone(2093, notes.length * 0.11, 0.6, { type: "triangle", gain: 0.12 });
  },

  /** Coins counting up while a win ticks into the meter. */
  coins(milliseconds: number) {
    if (voice === "classic") {
      // The credits counting up: quick ticks climbing in pitch the whole way, then a ding.
      const ticks = Math.min(48, Math.max(6, Math.round(milliseconds / 45)));
      for (let i = 0; i < ticks; i += 1) tone(700 * 2 ** ((i / ticks) * 1.6), (i * milliseconds) / ticks / 1000, 0.035, { type: "square", gain: 0.045 });
      tone(2093, milliseconds / 1000, 0.3, { type: "triangle", gain: 0.12 });
      return;
    }
    const count = Math.min(40, Math.max(4, Math.round(milliseconds / 55)));
    for (let i = 0; i < count; i += 1) tone(1900 + (i % 3) * 180, (i * milliseconds) / count / 1000, 0.05, { type: "square", gain: 0.05 });
  },

  /** Sizzling Hot: the winning symbols catching fire, a whoosh with a few crackles. */
  ignite() {
    noise(0, 0.5, { filter: "lowpass", freq: 300, sweepTo: 2600, gain: 0.16 });
    for (let i = 0; i < 9; i += 1) noise(0.05 + Math.random() * 0.75, 0.014, { filter: "highpass", freq: 2800 + Math.random() * 2400, gain: 0.04 + Math.random() * 0.06 });
  },

  /** Mines: a coin landing on a safe tile. Each later gem sits a little higher. */
  coinPop(step = 1) {
    const lift = Math.min(12, Math.max(0, step - 1)) * 28;
    noise(0, 0.028, { filter: "highpass", freq: 4800, gain: 0.18 });
    tone(1520 + lift, 0, 0.07, { type: "triangle", gain: 0.16 });
    tone(2140 + lift, 0.04, 0.1, { type: "square", gain: 0.05 });
  },

  /** Mines: the tile you opened was a mine. */
  explosion() {
    noise(0, 0.07, { filter: "highpass", freq: 1600, gain: 0.26 });
    noise(0.02, 0.48, { filter: "lowpass", freq: 480, sweepTo: 90, gain: 0.38 });
    tone(96, 0.02, 0.46, { type: "sine", gain: 0.4, slideTo: 38 });
    tone(420, 0, 0.12, { type: "sawtooth", gain: 0.07, slideTo: 80 });
  },

  /** Double or nothing: the card turning over. */
  cardFlip() {
    noise(0, 0.14, { filter: "bandpass", freq: 2400, sweepTo: 700, gain: 0.2 });
  },

  /** Double or nothing: the flashing card's beat, two notes in turn, in time with the card. */
  startGambleBeat() {
    this.stopGambleBeat();
    if (!ready()) return;
    let high = false;
    gambleBeat = setInterval(() => {
      high = !high;
      tone(high ? 880 : 660, 0, 0.07, { type: "square", gain: 0.05 });
    }, 260);
    // Never beat forever if the screen is left without stopping it.
    gambleBeatLimit = setTimeout(() => this.stopGambleBeat(), 60000);
  },

  stopGambleBeat() {
    if (gambleBeat) clearInterval(gambleBeat);
    if (gambleBeatLimit) clearTimeout(gambleBeatLimit);
    gambleBeat = null;
    gambleBeatLimit = null;
  },

  /** A right guess: two bright notes up. */
  gambleWin() {
    tone(988, 0.1, 0.14, { type: "square", gain: 0.12 });
    tone(1319, 0.22, 0.3, { type: "square", gain: 0.12 });
  },

  /** A wrong guess: a low falling tone. */
  gambleLose() {
    tone(220, 0.1, 0.45, { type: "sawtooth", gain: 0.12, slideTo: 90 });
  },

  /** Blackjack: a card sliding out of the shoe onto the felt. */
  cardDeal() {
    noise(0, 0.09, { filter: "bandpass", freq: 3200, sweepTo: 1200, gain: 0.16 });
    noise(0.07, 0.03, { filter: "highpass", freq: 2000, gain: 0.08 });
  },

  /** Roulette: a chip put down on the table. */
  chip() {
    noise(0, 0.035, { filter: "bandpass", freq: 3800, gain: 0.22 });
    tone(2600, 0, 0.05, { type: "triangle", gain: 0.06 });
  },

  /** Roulette: the ball rolling round the track, a low rumble fading as it slows. */
  ballRoll(milliseconds: number) {
    const seconds = milliseconds / 1000;
    const pieces = Math.max(1, Math.round(seconds / 0.25));
    for (let i = 0; i < pieces; i += 1) {
      const fade = 1 - i / pieces;
      noise(i * 0.25, 0.32, { filter: "bandpass", freq: 500 + 900 * fade, gain: 0.05 + 0.11 * fade });
    }
  },

  /** Roulette: the ball hitting a fret between pockets; softer as it settles. */
  pocketTick(strength: number) {
    const level = Math.max(0.15, Math.min(1, strength));
    noise(0, 0.025, { filter: "highpass", freq: 2600, gain: 0.2 * level });
    tone(1800 + Math.random() * 500, 0, 0.03, { type: "triangle", gain: 0.07 * level });
  },

  /** Roulette: the ball dropping into its pocket for good. */
  ballStop() {
    noise(0, 0.06, { filter: "bandpass", freq: 1400, gain: 0.25 });
    tone(320, 0, 0.12, { type: "sine", gain: 0.2, slideTo: 160 });
  },

  /** Book of Ra: free spins won, a fanfare in an Eastern scale. */
  freeSpinsWon() {
    [440, 466, 554, 587, 659, 698, 831, 880].forEach((freq, index) => tone(freq, index * 0.12, 0.22, { type: "triangle", gain: 0.13 }));
    tone(880, 1.0, 0.9, { type: "square", gain: 0.08 });
    tone(1319, 1.0, 0.9, { type: "triangle", gain: 0.08 });
  },

  /** Book of Ra: the book's pages flipping before the special symbol shows. */
  pageFlip(pages = 6) {
    for (let i = 0; i < pages; i += 1) noise(i * 0.11, 0.09, { filter: "bandpass", freq: 3000 - i * 200, sweepTo: 900, gain: 0.14 });
  },

  /** Book of Ra: the special symbol chosen, a low gong. */
  gong() {
    tone(110, 0, 1.6, { type: "sine", gain: 0.35, slideTo: 98 });
    tone(220, 0, 1.2, { type: "triangle", gain: 0.12, slideTo: 200 });
    noise(0, 0.25, { filter: "lowpass", freq: 600, gain: 0.2 });
  },

  /** Penalty: the referee's whistle as a shootout starts. */
  whistle() {
    tone(2800, 0, 0.18, { type: "square", gain: 0.06 });
    tone(3200, 0.16, 0.22, { type: "square", gain: 0.05 });
  },

  /** Penalty: the boot on the ball. */
  kick() {
    noise(0, 0.05, { filter: "lowpass", freq: 700, gain: 0.32 });
    tone(180, 0, 0.08, { type: "sine", gain: 0.22, slideTo: 70 });
  },

  /** Penalty: the ball in the net. */
  net() {
    noise(0, 0.22, { filter: "bandpass", freq: 2400, sweepTo: 600, gain: 0.2 });
    tone(880, 0.02, 0.16, { type: "triangle", gain: 0.1 });
  },

  /** Penalty: a short cheer after a goal. */
  cheer() {
    [523, 659, 784].forEach((freq, index) => tone(freq, index * 0.07, 0.16, { type: "triangle", gain: 0.08 }));
  },

  /** Penalty: the keeper getting a hand to it. */
  save() {
    noise(0, 0.08, { filter: "bandpass", freq: 900, gain: 0.28 });
    tone(160, 0.02, 0.28, { type: "sine", gain: 0.22, slideTo: 70 });
  },

  /** Plinko: the ball tapping a peg, a little higher for each row it falls. */
  peg(row: number, rows: number) {
    tone(1100 + (row / Math.max(1, rows)) * 900 + Math.random() * 60, 0, 0.035, { type: "triangle", gain: 0.05 });
  },

  /** Plinko: the ball dropping into a bucket. Under the stake a dull thud, over it a chime, a big one a fanfare. */
  bucket(multiplier: number) {
    if (multiplier >= 10) {
      this.win(multiplier >= 100);
      return;
    }
    if (multiplier > 1) {
      tone(1320, 0, 0.09, { type: "triangle", gain: 0.13 });
      tone(1760, 0.06, 0.14, { type: "triangle", gain: 0.1 });
      return;
    }
    noise(0, 0.05, { filter: "lowpass", freq: 700, gain: 0.16 });
    tone(220, 0, 0.09, { type: "sine", gain: 0.14, slideTo: 140 });
  },

  /** Dice: the dice shaken and thrown, a quick rattle of clicks. */
  diceRoll() {
    for (let i = 0; i < 6; i += 1) noise(i * 0.035 + Math.random() * 0.012, 0.03, { filter: "bandpass", freq: 2200 + Math.random() * 1600, gain: 0.12 - i * 0.012 });
    tone(300, 0.2, 0.05, { type: "sine", gain: 0.08, slideTo: 180 });
  },

  /** Dice: one die landing on the tray, a short wooden knock, a little higher for each die to the right. */
  dieLand(index: number) {
    noise(0, 0.035, { filter: "bandpass", freq: 1700 + index * 180, gain: 0.2 });
    tone(360 + index * 40, 0, 0.07, { type: "sine", gain: 0.16, slideTo: 210 });
  },

  /** Dice: the result. A win chimes, higher and longer the more it pays; a loss is a short low knock. */
  diceResult(won: boolean, multiplier: number) {
    if (!won) {
      tone(190, 0, 0.12, { type: "sine", gain: 0.16, slideTo: 120 });
      noise(0, 0.04, { filter: "lowpass", freq: 600, gain: 0.1 });
      return;
    }
    if (multiplier >= 10) {
      this.win(multiplier >= 50);
      return;
    }
    tone(988, 0, 0.1, { type: "triangle", gain: 0.13 });
    tone(1319, 0.07, 0.16, { type: "triangle", gain: 0.11 });
  },

  /** Keno: a ball drawn. On one of the Player's numbers it pops, a little higher for each hit; otherwise a soft tick. */
  kenoBall(hit: boolean, hits: number) {
    if (hit) {
      this.coinPop(hits);
      return;
    }
    tone(880 + Math.random() * 80, 0, 0.03, { type: "triangle", gain: 0.05 });
  },

  /** Keno: the round's result, like a Plinko bucket: a thud below the stake, a chime above it, a fanfare for a big win. */
  kenoResult(multiplier: number) {
    this.bucket(multiplier);
  },

  /** Coin Flip: the coin flicked off the thumb, a bright metal ting and a short whoosh. */
  coinToss() {
    tone(2637, 0, 0.3, { type: "sine", gain: 0.09 });
    tone(3951, 0.005, 0.2, { type: "sine", gain: 0.04 });
    noise(0.02, 0.28, { filter: "bandpass", freq: 1200, sweepTo: 3200, gain: 0.05 });
  },

  /** Coin Flip: the coin landing in the hand, a soft clink, then Dice's chime for a right call or its knock for a wrong one. */
  coinLand(won: boolean) {
    noise(0, 0.03, { filter: "highpass", freq: 3000, gain: 0.1 });
    tone(2093, 0, 0.1, { type: "sine", gain: 0.07 });
    this.diceResult(won, 1.8);
  },

  /** Scratch Cards: a card torn off the roll, a short papery rip. */
  ticket() {
    noise(0, 0.14, { filter: "bandpass", freq: 1800, sweepTo: 4200, gain: 0.08 });
  },

  /** Scratch Cards: a coin edge dragged over the foil, a short dry rasp. */
  scratch() {
    noise(0, 0.07, { filter: "bandpass", freq: 2600 + Math.random() * 1400, gain: 0.05 });
  },

  /** Scratch Cards: a box uncovered, a soft pop a little higher for each one. */
  scratchReveal(shown: number) {
    tone(620 + shown * 55, 0, 0.07, { type: "triangle", gain: 0.07 });
  },

  /** Scratch Cards: the card's result. The price back is a light tick; more is Plinko's chime or fanfare; nothing is its thud. */
  scratchResult(multiplier: number) {
    if (multiplier === 1) {
      tone(1046, 0, 0.1, { type: "triangle", gain: 0.1 });
      return;
    }
    this.bucket(multiplier);
  },

  /** Book of Ra: the special symbol growing to fill a reel, a rising shimmer. */
  expand(reel: number) {
    const base = 330 * 2 ** (reel / 6);
    tone(base, 0, 0.45, { type: "triangle", gain: 0.12, slideTo: base * 2 });
    noise(0, 0.4, { filter: "highpass", freq: 4000, sweepTo: 8000, gain: 0.05 });
  },
};
