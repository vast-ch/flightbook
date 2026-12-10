import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { Level } from 'src/app/shared/domain/level';
import { StartRatingComponent } from '../start-rating/start-rating.component';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'fb-level',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './level.component.html',
    styleUrl: './level.component.scss',
    imports: [StartRatingComponent, TranslatePipe]
})
export class LevelComponent implements OnInit{
  @Input()
  level: Level | undefined;

  @Output() saveLevelEvent = new EventEmitter<Level>();

  constructor() { }

  ngOnInit(): void {
  }

  saveLevel(value: number, key: any) {
    if (this.level) {
      this.level[key] = value;
      this.saveLevelEvent.emit(this.level);
    }
  }
}
