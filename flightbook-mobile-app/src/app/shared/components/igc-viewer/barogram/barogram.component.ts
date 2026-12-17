import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    Input,
    OnDestroy,
    ViewChild,
    computed,
    output,
    signal,
} from '@angular/core';
import { ChartConfiguration, ChartData, Plugin } from 'chart.js';
import { BaseChartDirective } from 'ng2-charts';
import { themeColor, withAlpha } from 'src/app/shared/util/theme-color';
import type { Flight } from '../core/flight';

export interface BarogramInput {
    flight: Flight;
    /** Ground under every fix, in the reference of the drawn series. */
    ground: number[];
}

/*
 * Line colours. The ground is a map colour (earth), not a theme token; the
 * altitude lines use the accent and a warm counterpart, the same pair the
 * readout swatches show.
 */
export const GROUND_COLOR = '#8b5e3c';
export const BARO_COLOR = '#f08c00';
export function gpsColor(): string {
    return themeColor('--fb-accent', '#45b1fd');
}

const TIME_TICK = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

/**
 * Barogram of the 3D viewer: ground, GPS and pressure altitude over time, with a
 * playhead and drag-to-scrub.
 *
 * The playhead is a positioned element, not a chart redraw: it moves on every
 * playback frame, and redrawing thousands of points 30 times a second would cost
 * more than the 3D scene. It is written straight to the element's style - a
 * signal would run change detection on every frame for a single transform.
 */
@Component({
    selector: 'fb-igc-barogram',
    templateUrl: './barogram.component.html',
    styleUrls: ['./barogram.component.scss'],
    imports: [BaseChartDirective],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarogramComponent implements OnDestroy {

    @ViewChild(BaseChartDirective) chartDirective?: BaseChartDirective;
    @ViewChild('playhead') playhead?: ElementRef<HTMLDivElement>;

    /** Flight time (ms) the user scrubbed to. */
    readonly scrub = output<number>();

    private readonly input = signal<BarogramInput | null>(null);
    private currentMs = 0;
    private frame = 0;
    private dragging = false;

    @Input({ required: true }) set data(value: BarogramInput) {
        this.input.set(value);
        this.currentMs = value?.flight.startTime ?? 0;
    }

    readonly chartData = computed<ChartData<'line', { x: number; y: number | null }[]>>(() => {
        const value = this.input();
        if (!value) {
            return { datasets: [] };
        }
        const { flight, ground } = value;
        const point = (i: number, y: number) => ({ x: flight.fixes[i].time, y: Number.isFinite(y) ? Math.round(y) : null });
        return {
            datasets: [
                {
                    data: flight.fixes.map((_, i) => point(i, ground[i])),
                    borderColor: GROUND_COLOR,
                    backgroundColor: withAlpha(GROUND_COLOR, 0.45),
                    borderWidth: 1,
                    fill: 'start',
                    order: 3,
                },
                {
                    data: flight.fixes.map((f, i) => point(i, f.gpsAlt)),
                    borderColor: gpsColor(),
                    borderWidth: 2,
                    order: 1,
                },
                {
                    data: flight.fixes.map((f, i) => point(i, f.pressureAlt)),
                    borderColor: BARO_COLOR,
                    borderWidth: 1.5,
                    borderDash: [6, 4],
                    order: 2,
                },
            ],
        };
    });

    /**
     * Places the playhead again whenever the chart lays out (first render,
     * resize, new data): the x scale moved under it. Per instance - it closes
     * over this component - and [plugins] applies it to this chart only.
     */
    readonly chartPlugins: Plugin<'line'>[] = [{
        id: 'fbPlayheadSync',
        afterLayout: () => this.setTime(this.currentMs),
    }];

    readonly chartOptions: ChartConfiguration<'line'>['options'] = {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        parsing: false,
        normalized: true,
        spanGaps: false,
        events: [], // scrubbing is handled by pointer events below; no tooltips
        elements: { point: { radius: 0 }, line: { tension: 0 } },
        layout: { padding: { top: 4, right: 8 } },
        plugins: {
            legend: { display: false },
            tooltip: { enabled: false },
            decimation: { enabled: true, algorithm: 'lttb', samples: 400 },
        },
        scales: {
            x: {
                type: 'linear',
                bounds: 'data',
                grid: { display: false },
                border: { display: false },
                ticks: {
                    maxTicksLimit: 6,
                    maxRotation: 0,
                    color: themeColor('--fb-text-muted', '#6c8394'),
                    font: { size: 10 },
                    callback: (value) => TIME_TICK.format(new Date(Number(value))),
                },
            },
            y: {
                grid: { color: themeColor('--fb-hairline', '#e7f0f7') },
                border: { display: false },
                ticks: {
                    maxTicksLimit: 4,
                    color: themeColor('--fb-text-muted', '#6c8394'),
                    font: { size: 10 },
                    callback: (value) => `${value} m`,
                },
            },
        },
    };

    /** Move the playhead. Cheap: coalesced to one style write per animation frame. */
    setTime(timeMs: number): void {
        this.currentMs = timeMs;
        if (!this.frame) {
            this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                this.drawPlayhead();
            });
        }
    }


    onPointerDown(event: PointerEvent): void {
        this.dragging = true;
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        this.scrubAt(event);
    }

    onPointerMove(event: PointerEvent): void {
        if (this.dragging) {
            this.scrubAt(event);
        }
    }

    onPointerUp(): void {
        this.dragging = false;
    }

    ngOnDestroy(): void {
        cancelAnimationFrame(this.frame);
    }

    private scrubAt(event: PointerEvent): void {
        const chart = this.chartDirective?.chart;
        const value = this.input();
        if (!chart || !value) {
            return;
        }
        const rect = chart.canvas.getBoundingClientRect();
        const x = Math.min(Math.max(event.clientX - rect.left, chart.chartArea.left), chart.chartArea.right);
        const ms = chart.scales['x'].getValueForPixel(x);
        const { startTime, endTime } = value.flight;
        this.scrub.emit(Math.min(Math.max(ms, startTime), endTime));
    }

    private drawPlayhead(): void {
        const chart = this.chartDirective?.chart;
        const el = this.playhead?.nativeElement;
        if (!chart || !el) {
            return;
        }
        const x = chart.scales['x'].getPixelForValue(this.currentMs);
        el.style.top = `${chart.chartArea.top}px`;
        el.style.height = `${chart.chartArea.bottom - chart.chartArea.top}px`;
        el.style.transform = `translateX(${x.toFixed(1)}px)`;
    }
}
