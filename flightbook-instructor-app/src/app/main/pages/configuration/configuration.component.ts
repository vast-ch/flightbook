import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { School } from 'src/app/shared/domain/school';
import { SchoolSettingComponent } from '../../component/school-setting/school-setting.component';
import { TeamComponent } from '../../component/team/team.component';
import { AppointmentTypeComponent } from '../../component/appointment-type/appointment-type.component';
import { TandemConfigComponent } from '../../component/tandem-config/tandem-config.component';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'app-configuration',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './configuration.component.html',
    styleUrls: ['./configuration.component.scss'],
    imports: [SchoolSettingComponent, TeamComponent, AppointmentTypeComponent, TandemConfigComponent, TranslatePipe]
})
export class ConfigurationComponent implements OnInit, OnDestroy {

  school = signal<School | undefined>(undefined);
  unsubscribe$ = new Subject<void>();

  constructor(
    private route: ActivatedRoute,
    private accountService: AccountService
  ) { }

  ngOnInit(): void {
    this.school.set(this.accountService.currentSelectedSchool);
    
    this.accountService.changeSelectedSchool$.pipe(takeUntil(this.unsubscribe$)).subscribe((school: School) => {
      this.school.set(school);
    });
    
    this.route.queryParams.pipe(takeUntil(this.unsubscribe$)).subscribe(params => {
      // If school parameter is provided, switch to that school
      if (params['google_calendar'] && params['school']) {
        const schoolId = parseInt(params['school'], 10);
        this.accountService.getSchools().pipe(takeUntil(this.unsubscribe$)).subscribe((schools: School[]) => {
          const school = schools.find(s => s.id === schoolId);
          if (school) {
            this.accountService.setCurrentSchool(school);
          }
        });
      }
    });
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

}
