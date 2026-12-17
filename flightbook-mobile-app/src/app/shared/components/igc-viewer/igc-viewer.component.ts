import {
    AfterViewInit,
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    HostListener,
    Input,
    OnDestroy,
    ViewChild,
    inject,
    signal,
} from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { IonButton, IonIcon, IonSelect, IonSelectOption, IonSpinner, ModalController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { business, businessOutline, close, eye, paperPlane, pause, play } from 'ionicons/icons';
import { BarogramComponent, BARO_COLOR, gpsColor, type BarogramInput } from './barogram/barogram.component';
import { parseFlight, type Flight } from './core/flight';
import { formatReadout, type ReadoutValues } from './core/readout';
import { SPEEDS } from './core/speeds';
import type { AltitudeSeries } from './core/altitude';
import type { CameraMode, IgcEngine } from './engine/igc-engine';

type EngineModule = typeof import('./engine/igc-engine');

/** Readout refresh while playing: the same rate as the 2D map's bindings. */
const READOUT_SYNC_MS = 100;
/** Altitude-correction notices hide themselves after this long. */
const NOTICE_MS = 9000;

let engineModule: Promise<EngineModule> | null = null;

/**
 * Loads the Cesium side once per app session. Everything Cesium - the library,
 * its workers, textures and widget CSS - is fetched from here and only here, so
 * nothing of it is downloaded until a pilot opens the 3D viewer.
 */
function loadIgcEngine(): Promise<EngineModule> {
    if (!engineModule) {
        // Read by Cesium on first use to find Workers/, Assets/ and ThirdParty/
        // (copied to cesium/ by angular.json). Resolved against the document so
        // it holds on the web and under the Capacitor schemes alike.
        const baseUrl = new URL('cesium/', document.baseURI).href;
        (window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = baseUrl;
        if (!document.querySelector('link[data-cesium-widgets]')) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = `${baseUrl}Widgets/widgets.css`;
            link.dataset['cesiumWidgets'] = '';
            document.head.appendChild(link);
        }
        engineModule = import('./engine/igc-engine').catch((err) => {
            engineModule = null; // offline: let the next opening try again
            throw err;
        });
    }
    return engineModule;
}

type ViewerState = 'loading' | 'ready' | 'error';

/**
 * 3D replay of an IGC track on swisstopo terrain (CesiumJS). Opened as a
 * fullscreen modal from the flight form's track card; closing the modal
 * destroys the WebGL context.
 */
@Component({
    selector: 'fb-igc-viewer',
    templateUrl: './igc-viewer.component.html',
    styleUrls: ['./igc-viewer.component.scss'],
    imports: [TranslatePipe, IonButton, IonIcon, IonSelect, IonSelectOption, IonSpinner, BarogramComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IgcViewerComponent implements AfterViewInit, OnDestroy {

    private readonly modalCtrl = inject(ModalController);
    private readonly translate = inject(TranslateService);

    @Input({ required: true }) igcFile: string;

    @ViewChild('map', { static: true }) mapEl: ElementRef<HTMLDivElement>;
    @ViewChild(BarogramComponent) barogramCmp?: BarogramComponent;

    readonly speeds = SPEEDS;
    readonly gpsColor = gpsColor();
    readonly baroColor = BARO_COLOR;

    readonly state = signal<ViewerState>('loading');
    readonly errorKey = signal<string | null>(null);
    /** Play/view controls are enabled after the fly-in to the takeoff. */
    readonly controlsEnabled = signal(false);
    readonly playing = signal(false);
    readonly speed = signal<number>(1);
    readonly mode = signal<CameraMode>('glider');
    readonly buildings = signal(false);
    readonly readout = signal<ReadoutValues | null>(null);
    readonly barogram = signal<BarogramInput | null>(null);
    readonly notice = signal<string | null>(null);

    private engine: IgcEngine | null = null;
    private flight: Flight | null = null;
    private ground: number[] = [];
    private series: AltitudeSeries = 'gps';
    private destroyed = false;
    private readoutMs = 0;
    private readoutTimer = 0;
    private noticeTimer = 0;

    constructor() {
        addIcons({ close, play, pause, eye, paperPlane, business, businessOutline });
    }

    ngAfterViewInit(): void {
        void this.start();
    }

    ngOnDestroy(): void {
        this.destroyed = true;
        window.clearTimeout(this.readoutTimer);
        window.clearTimeout(this.noticeTimer);
        this.engine?.destroy();
        this.engine = null;
    }

    /** App sent to the background (or the tab hidden): no frames, no battery. */
    @HostListener('document:visibilitychange')
    onVisibilityChange(): void {
        if (document.hidden) {
            this.engine?.suspend();
        } else {
            this.engine?.resume();
        }
    }

    close(): void {
        void this.modalCtrl.dismiss();
    }

    togglePlay(): void {
        this.engine?.togglePlay();
    }

    toggleMode(): void {
        this.engine?.toggleMode();
    }

    toggleBuildings(): void {
        const next = !this.buildings();
        this.buildings.set(next);
        this.engine?.setBuildings(next);
    }

    setSpeed(value: number): void {
        this.engine?.setSpeed(Number(value));
    }

    seek(timeMs: number): void {
        this.engine?.seek(timeMs);
    }

    dismissNotice(): void {
        window.clearTimeout(this.noticeTimer);
        this.notice.set(null);
    }

    private async start(): Promise<void> {
        let flight: Flight;
        try {
            flight = parseFlight(this.igcFile);
        } catch {
            return this.fail('flight.viewer3d.errorFile');
        }

        let module: EngineModule;
        try {
            module = await loadIgcEngine();
        } catch (err) {
            console.error('[igc-viewer] engine download failed', err);
            return this.fail('flight.viewer3d.errorDownload');
        }
        if (this.destroyed) {
            return;
        }

        try {
            this.engine = module.createIgcEngine(this.mapEl.nativeElement, {
                onTime: (ms) => this.onTime(ms),
                onState: (playing, multiplier) => {
                    this.playing.set(playing);
                    this.speed.set(multiplier);
                },
                onMode: (mode) => this.mode.set(mode),
            });
        } catch (err) {
            console.error('[igc-viewer] 3D map failed to start', err);
            return this.fail('flight.viewer3d.errorWebgl');
        }

        try {
            // Terrain sampling for the altitude correction waits for the terrain
            // itself, so both run side by side with the overview loading.
            const [firstView, loaded] = await Promise.all([this.engine.firstView, this.engine.load(flight)]);
            if (!loaded || this.destroyed) {
                return;
            }
            this.flight = flight;
            this.ground = loaded.ground;
            this.series = loaded.series;
            this.barogram.set({ flight, ground: loaded.ground });
            this.readout.set(formatReadout(flight, loaded.ground, loaded.series, flight.startTime));
            this.state.set('ready');

            const notices = loaded.notices.map((n) => this.translate.instant(`flight.viewer3d.notice.${n.key}`, n.params));
            if (firstView === 'terrain-failed') {
                notices.unshift(this.translate.instant('flight.viewer3d.terrainFailed'));
            }
            if (notices.length) {
                this.showNotice(notices.join(' '));
            }

            await this.engine?.flyToStart();
            if (!this.destroyed) {
                this.controlsEnabled.set(true);
            }
        } catch (err) {
            console.error('[igc-viewer] flight failed to load', err);
            this.fail('flight.viewer3d.errorLoad');
        }
    }

    private fail(key: string): void {
        if (this.destroyed) {
            return;
        }
        this.engine?.destroy();
        this.engine = null;
        this.errorKey.set(key);
        this.state.set('error');
    }

    /**
     * Runs on every frame while playing. The playhead moves without change
     * detection; the readout signal is refreshed at most every READOUT_SYNC_MS,
     * trailing, so it always ends on the last position (pause, scrub).
     */
    private onTime(ms: number): void {
        this.barogramCmp?.setTime(ms);
        this.readoutMs = ms;
        if (this.readoutTimer) {
            return;
        }
        this.readoutTimer = window.setTimeout(() => {
            this.readoutTimer = 0;
            if (this.flight) {
                this.readout.set(formatReadout(this.flight, this.ground, this.series, this.readoutMs));
            }
        }, READOUT_SYNC_MS);
    }

    private showNotice(text: string): void {
        this.notice.set(text);
        window.clearTimeout(this.noticeTimer);
        this.noticeTimer = window.setTimeout(() => this.notice.set(null), NOTICE_MS);
    }
}
