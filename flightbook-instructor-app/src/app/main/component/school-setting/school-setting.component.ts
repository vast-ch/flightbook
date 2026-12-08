import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { MatSlideToggleChange, MatSlideToggle } from '@angular/material/slide-toggle';
import { AccountService } from 'src/app/core/services/account.service';
import { SchoolService } from 'src/app/core/services/school.service';
import { School } from 'src/app/shared/domain/school';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { availableStartPages, resolveStartPage, SchoolConfig, SchoolModule, StartPage } from 'src/app/shared/domain/school-config';
import { MatCard } from '@angular/material/card';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatSelect } from '@angular/material/select';
import { MatOption } from '@angular/material/core';
import { MatIcon } from '@angular/material/icon';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'fb-school-setting',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './school-setting.component.html',
    styleUrl: './school-setting.component.scss',
    imports: [MatCard, MatSlideToggle, MatFormField, MatSelect, MatOption, MatIcon, MatLabel, ReactiveFormsModule, FormsModule, MatButton, TranslatePipe]
})
export class SchoolSettingComponent implements OnInit, OnDestroy {
  school = signal<School | undefined>(undefined);
  googleCalendarConnected = signal(false);
  googleCalendarLoading = signal(false);
  availableCalendars = signal<Array<{ id: string; summary: string; primary: boolean }>>([]);
  selectedCalendarId = signal('');
  calendarChecked = signal(false);
  calendarsLoaded = signal(false);
  // Latest request wins: every await below re-checks this, so a school switch abandons whatever
  // was in flight and one school's calendars can never be combined with another's config.
  private calendarRequest = 0;
  private destroyed = false;
  unsubscribe$ = new Subject<void>();

  readonly startPageLabels: Record<StartPage, string> = {
    'students': 'menu.students',
    'appointments': 'menu.appointments',
    'tandem-pilots': 'menu.tandemPilots',
  };

  get startPageOptions(): StartPage[] {
    return availableStartPages(this.school()?.configuration);
  }

  get selectedStartPage(): StartPage {
    return resolveStartPage(this.school()?.configuration);
  }

  constructor(
    private schoolService: SchoolService,
    private accountService: AccountService,
    private route: ActivatedRoute
  ) {
    this.school.set(this.accountService.currentSelectedSchool);
  }

  ngOnInit() {
    // Subscribe to school changes to refresh status
    this.accountService.changeSelectedSchool$.pipe(takeUntil(this.unsubscribe$)).subscribe((school: School) => {
      this.school.set(school);
      this.resetCalendarState();
      this.checkGoogleCalendarStatus();
    });
    this.handleOAuthCallback();
    this.checkGoogleCalendarStatus();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.calendarRequest++;
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

  async changeValidateFlights(event: MatSlideToggleChange) {
    const school = this.school();
    if (school) {
      this.ensureSchoolModule(school).validateFlights = event.checked;
      this.updateConfiguration();
    }
  }

  async changeCommentsOnSubscription(event: MatSlideToggleChange) {
    const school = this.school();
    if (school) {
      this.ensureSchoolModule(school).commentsOnSubscription = event.checked;
      this.updateConfiguration();
    }
  }

  async changeStartPage(startPage: StartPage) {
    const school = this.school();
    if (!school?.id) return;

    (school.configuration ??= new SchoolConfig()).startPage = startPage;
    await firstValueFrom(this.schoolService.updateSchoolConfiguration(school.id, { startPage }));
  }

  async updateConfiguration() {
    const school = this.school();
    if (school?.id) {
      await firstValueFrom(this.schoolService.updateSchoolConfiguration(school.id, { schoolModule: school.configuration?.schoolModule }));
    }
  }

  async checkGoogleCalendarStatus() {
    const school = this.school();
    if (!school?.id) return;

    const request = ++this.calendarRequest;
    try {
      const status = await firstValueFrom(this.schoolService.getGoogleCalendarStatus(school.id));
      if (request !== this.calendarRequest) return;

      this.googleCalendarConnected.set(status.connected);
      this.calendarChecked.set(true);

      if (status.connected) {
        await this.loadAvailableCalendars(school, request);
      }
    } catch (error) {
      if (request !== this.calendarRequest) return;

      this.calendarChecked.set(true);
      console.error('Failed to check Google Calendar status:', error);
    }
  }

  private async loadAvailableCalendars(school: School, request: number) {
    try {
      const calendars = await firstValueFrom(this.schoolService.getAvailableCalendars(school.id!));
      if (request !== this.calendarRequest) return;

      this.availableCalendars.set(calendars);
      const configuredCalendarId = school.configuration?.googleCalendar?.calendarId;

      if (configuredCalendarId && configuredCalendarId !== 'primary') {
        this.selectedCalendarId.set(configuredCalendarId);
      } else {
        const primaryCalendar = calendars.find(cal => cal.primary);
        const calendarId = primaryCalendar?.id || calendars[0]?.id || 'primary';
        this.selectedCalendarId.set(calendarId);

        if (calendarId !== 'primary') {
          await firstValueFrom(this.schoolService.updateGoogleCalendar(school.id!, calendarId));
          this.rememberCalendar(school, calendarId);
          if (request !== this.calendarRequest) return;
        }
      }

      this.calendarsLoaded.set(true);
    } catch (error: any) {
      if (request !== this.calendarRequest) return;

      if (error?.error?.message === 'GOOGLE_CALENDAR_TOKEN_EXPIRED') {
        this.googleCalendarConnected.set(false);
        this.availableCalendars.set([]);
      }
    }
  }

  async onCalendarChange() {
    const school = this.school();
    if (!school?.id) return;

    const calendarId = this.selectedCalendarId();
    this.googleCalendarLoading.set(true);
    try {
      await firstValueFrom(this.schoolService.updateGoogleCalendar(school.id, calendarId));
      this.rememberCalendar(school, calendarId);
    } catch (error) {
      console.error('Failed to update calendar selection:', error);
    } finally {
      this.googleCalendarLoading.set(false);
    }
  }

  async connectGoogleCalendar() {
    const school = this.school();
    if (!school?.id) return;

    this.googleCalendarLoading.set(true);
    try {
      const response = await firstValueFrom(this.schoolService.getGoogleCalendarAuthUrl(school.id));
      window.location.href = response.authUrl;
    } catch (error) {
      console.error('Failed to get Google Calendar auth URL:', error);
      this.googleCalendarLoading.set(false);
    }
  }

  async disconnectGoogleCalendar() {
    const school = this.school();
    if (!school?.id) return;

    this.calendarRequest++;
    this.googleCalendarLoading.set(true);
    try {
      await firstValueFrom(this.schoolService.disconnectGoogleCalendar(school.id));
      if (school.configuration) {
        school.configuration.googleCalendar = undefined;
      }
      if (school === this.school()) {
        this.resetCalendarState();
        this.calendarChecked.set(true);
      }
    } catch (error) {
      console.error('Failed to disconnect Google Calendar:', error);
      // calendarRequest++ above abandoned any pending check, so the card would stay half loaded.
      if (school === this.school() && !this.destroyed) {
        this.checkGoogleCalendarStatus();
      }
    } finally {
      this.googleCalendarLoading.set(false);
    }
  }

  private resetCalendarState() {
    this.calendarRequest++;
    this.googleCalendarConnected.set(false);
    this.calendarChecked.set(false);
    this.calendarsLoaded.set(false);
    this.availableCalendars.set([]);
    this.selectedCalendarId.set('');
  }

  /** Supplies every field the API requires of a new module, so a missing one saves, not 400s. */
  private ensureSchoolModule(school: School): SchoolModule {
    const configuration = (school.configuration ??= new SchoolConfig());
    return (configuration.schoolModule ??= {
      active: true,
      validateFlights: false,
      userCanEditControlSheet: true,
      commentsOnSubscription: false,
    });
  }

  /** Keeps the cached school in step, so the auto-default PUT does not repeat on every page open. */
  private rememberCalendar(school: School, calendarId: string) {
    const configuration = (school.configuration ??= new SchoolConfig());
    configuration.googleCalendar = { ...configuration.googleCalendar, calendarId };
  }

  private handleOAuthCallback() {
    // Check parent route query params (configuration route)
    this.route.parent?.queryParams.pipe(takeUntil(this.unsubscribe$)).subscribe(params => {
      if (params['google_calendar']) {
        if (params['google_calendar'] === 'success') {
          // Refresh status after successful OAuth
          this.checkGoogleCalendarStatus();
        } else if (params['google_calendar'] === 'error') {
          console.error('Google Calendar connection failed:', params['message']);
        }
      }
    });
  }
}
