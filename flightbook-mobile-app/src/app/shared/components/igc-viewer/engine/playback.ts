/**
 * Playback: clock range/multiplier, play/pause and seeking. No DOM: the Angular
 * component renders the controls from `onState`.
 */
import { ClockRange, ClockStep, JulianDate, type Viewer } from 'cesium';
import type { Flight } from '../core/flight';
import { SPEEDS } from '../core/speeds';

export interface PlaybackHooks {
  /** Every clock tick while playing, and after every seek. */
  onTime(timeMs: number): void;
  /** After an explicit jump in time (seek, scrub, step). */
  onSeek(timeMs: number): void;
  /** Play state or speed changed. */
  onState(playing: boolean, multiplier: number): void;
}

export class Playback {
  private flight: Flight | null = null;

  constructor(
    private readonly viewer: Viewer,
    private readonly hooks: PlaybackHooks,
  ) {
    const { clock } = viewer;
    clock.shouldAnimate = false;
    clock.clockStep = ClockStep.SYSTEM_CLOCK_MULTIPLIER;
    clock.multiplier = 1;

    clock.onTick.addEventListener(() => {
      // Paused: nothing moves, so nothing to report (the tick still fires every frame).
      if (!this.flight || !clock.shouldAnimate) return;
      if (JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime)) this.pause();
      viewer.scene.requestRender();
      this.hooks.onTime(this.currentTimeMs);
    });
  }

  load(flight: Flight): void {
    this.flight = flight;
    const { clock } = this.viewer;
    clock.startTime = JulianDate.fromDate(new Date(flight.startTime));
    clock.stopTime = JulianDate.fromDate(new Date(flight.endTime));
    clock.currentTime = clock.startTime.clone();
    clock.clockRange = ClockRange.CLAMPED;
    this.pause();
    this.hooks.onTime(flight.startTime);
  }

  get isPlaying(): boolean {
    return this.viewer.clock.shouldAnimate;
  }

  get multiplier(): number {
    return this.viewer.clock.multiplier;
  }

  get currentTimeMs(): number {
    return JulianDate.toDate(this.viewer.clock.currentTime).getTime();
  }

  play(): void {
    if (!this.flight) return;
    const { clock } = this.viewer;
    if (JulianDate.greaterThanOrEquals(clock.currentTime, clock.stopTime)) {
      this.seek(this.flight.startTime); // restart from the beginning (snaps the camera)
    }
    clock.shouldAnimate = true;
    this.emitState();
    this.viewer.scene.requestRender();
  }

  pause(): void {
    this.viewer.clock.shouldAnimate = false;
    this.emitState();
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  setMultiplier(multiplier: number): void {
    this.viewer.clock.multiplier = SPEEDS.includes(multiplier as (typeof SPEEDS)[number]) ? multiplier : 1;
    this.emitState();
  }

  /** Jump to a flight time (ms); keeps the play/pause state. */
  seek(timeMs: number): void {
    if (!this.flight) return;
    const ms = Math.min(Math.max(timeMs, this.flight.startTime), this.flight.endTime);
    this.viewer.clock.currentTime = JulianDate.fromDate(new Date(ms));
    this.hooks.onSeek(ms);
    this.hooks.onTime(ms);
    this.viewer.scene.requestRender();
  }

  private emitState(): void {
    this.hooks.onState(this.isPlaying, this.multiplier);
  }
}
