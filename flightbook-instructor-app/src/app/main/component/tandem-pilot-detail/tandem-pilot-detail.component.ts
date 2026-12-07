import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, Signal, SimpleChanges, ViewChild, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatTableModule } from '@angular/material/table';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TandemPilot } from 'src/app/shared/domain/tandem-pilot';
import { School } from 'src/app/shared/domain/school';
import { Flight } from 'src/app/shared/domain/flight';
import { DeviceSizeService } from 'src/app/core/services/device-size.service';
import { finalize, firstValueFrom, Subject, Subscription, takeUntil } from 'rxjs';
import { SchoolService } from 'src/app/core/services/school.service';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { PassengerConfirmation } from 'src/app/shared/domain/passenger-confirmation';
import { PagerEntity } from 'src/app/shared/domain/pagerEntity';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TandemSchoolPaymentState } from 'src/app/shared/domain/tandem-school-payment-state';
import { CustomFieldDefinition } from 'src/app/shared/domain/school-config';
import { FormsModule } from '@angular/forms';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { PaymentFormDialogComponent } from '../payment-form-dialog/payment-form-dialog.component';
import { ExportDialogComponent } from '../export-dialog/export-dialog.component';
import { ExportTandemDataService } from 'src/app/core/services/export-tandem-data.service';

@Component({
  selector: 'fb-tandem-pilot-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tandem-pilot-detail.component.html',
  styleUrls: ['./tandem-pilot-detail.component.scss'],
  standalone: true,
  imports: [
    CommonModule,
    MatButtonModule,
    MatIconModule,
    MatCardModule,
    MatTableModule,
    MatTooltipModule,
    MatPaginatorModule,
    MatFormFieldModule,
    MatInputModule,
    MatDialogModule,
    FormsModule,
    TranslateModule
  ],
  providers: [DatePipe]
})
export class TandemPilotDetailComponent implements OnChanges, OnDestroy {
  @Input()
  tandemPilot: TandemPilot | undefined;

  @Input()
  school: School | undefined;

  /** The list is still loading, so "no pilot selected" would only be a flash. */
  @Input()
  listLoading = false;

  @Output() backButtonClick = new EventEmitter();
  @Output() removeUserButtonClick = new EventEmitter();

  flights = signal<Flight[]>([]);
  flightsPagerEntity = signal(new PagerEntity<Flight[]>());

  passengerConfirmations = signal<PassengerConfirmation[]>([]);
  passengerConfirmationsPagerEntity = signal(new PagerEntity<PassengerConfirmation[]>());
  unsubscribe$ = new Subject<void>();

  flightsLoading = signal(false);
  passengersLoading = signal(false);
  /** Placeholder rows for the table skeletons and the whole-pane skeleton. */
  readonly skeletonRows = [0, 1, 2, 3, 4];
  // Held per table so a newer load can cancel an older one: rapid pilot clicks must
  // never let a slower, older response overwrite the current data.
  private flightsSubscription: Subscription | undefined;
  private passengersSubscription: Subscription | undefined;

  @ViewChild('passengerConfirmationsPaginator') passengerConfirmationsPaginator: MatPaginator | undefined;
  @ViewChild('flightsPaginator') flightsPaginator: MatPaginator | undefined;

  displayedFlightColumns: string[] = [];
  displayedPassengerColumns: string[] = ['date', 'name', 'place', 'phone', 'email', 'canUseData'];

  // Expose enum for template access
  TandemSchoolPaymentState = TandemSchoolPaymentState;

  get isMobile(): Signal<boolean> {
    return this.deviceSize.isMobile;
  }

  constructor(
    private deviceSize: DeviceSizeService,
    private schoolService: SchoolService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private datePipe: DatePipe,
    private exportService: ExportTandemDataService
  ) { }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['school'] && changes['school'].currentValue) {
      this.buildDisplayedFlightColumns();
    }
    
    if (changes['tandemPilot'] && changes['tandemPilot'].currentValue) {
      this.reloadTables();
    }
  }

  ngOnDestroy(): void {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

  /** Pilot changed: drop the old rows and counts first, so nothing from the previous pilot stays
   *  on screen while both tables load from page 1. A given page size also stays on the cleared
   *  pager entity: the paginator binds to it, and would otherwise fall back to 5 until the
   *  response arrives. */
  private reloadTables(flightsLimit?: number, passengersLimit?: number) {
    this.flights.set([]);
    const flightsPagerEntity = new PagerEntity<Flight[]>();
    flightsPagerEntity.itemsPerPage = flightsLimit;
    this.flightsPagerEntity.set(flightsPagerEntity);
    this.passengerConfirmations.set([]);
    const passengerConfirmationsPagerEntity = new PagerEntity<PassengerConfirmation[]>();
    passengerConfirmationsPagerEntity.itemsPerPage = passengersLimit;
    this.passengerConfirmationsPagerEntity.set(passengerConfirmationsPagerEntity);

    this.loadFlights(undefined, flightsLimit);
    if (this.tandemPilot?.id) {
      this.loadPassengerConfirmations(this.tandemPilot.id, undefined, passengersLimit);
    }
  }

  loadFlights(offset: number | undefined = undefined, limit = 5) {
    if (!this.tandemPilot?.id) return;

    if (!offset && this.flightsPaginator) {
      this.flightsPaginator.pageIndex = 0;
    }

    // Unsubscribing runs the previous request's finalize, so the flag is set after it.
    this.flightsSubscription?.unsubscribe();
    this.flightsLoading.set(true);

    this.flightsSubscription = this.schoolService.getTandemPilotFlightsBySchoolIdAndTandemPilotId({ limit, offset }, this.school!.id!, this.tandemPilot.id)
      .pipe(takeUntil(this.unsubscribe$), finalize(() => this.flightsLoading.set(false)))
      .subscribe((pagerEntity) => {
        this.flightsPagerEntity.set(pagerEntity);
        this.flights.set(pagerEntity.entity || []);
      });
  }

  loadPassengerConfirmations(tandemPilotId: number, offset: number | undefined = undefined, limit = 5) {
    if (!offset && this.passengerConfirmationsPaginator) {
      this.passengerConfirmationsPaginator.pageIndex = 0;
    }

    this.passengersSubscription?.unsubscribe();
    this.passengersLoading.set(true);

    this.passengersSubscription = this.schoolService.getPassengerConfirmationsBySchoolIdAndTandemPilotId({ limit, offset }, this.school!.id!, tandemPilotId)
      .pipe(takeUntil(this.unsubscribe$), finalize(() => this.passengersLoading.set(false)))
      .subscribe((pagerEntity) => {
        this.passengerConfirmationsPagerEntity.set(pagerEntity);
        this.passengerConfirmations.set(pagerEntity.entity || []);
      });
  }

  handlePassengerConfirmationPage(event: any) {
    let offset = event.pageIndex * event.pageSize;
    if (this.tandemPilot?.id) {
      // The table shows the skeleton rows until the new page arrives.
      this.passengerConfirmations.set([]);
      this.loadPassengerConfirmations(this.tandemPilot?.id, offset, event.pageSize);
    }
  }

  handleFlightsPage(event: any) {
    let offset = event.pageIndex * event.pageSize;
    if (this.tandemPilot?.id) {
      this.flights.set([]);
      this.loadFlights(offset, event.pageSize);
    }
  }

  getActiveCustomFields(): CustomFieldDefinition[] {
    if (!this.school?.configuration?.tandemModule?.flightConfig?.customFields) {
      return [];
    }
    return this.school.configuration.tandemModule.flightConfig.customFields.filter(f => !f.disabled);
  }

  buildDisplayedFlightColumns(): void {
    const baseColumns = ['paymentButtons', 'nb', 'date', 'start', 'landing', 'glider', 'time', 'km', 'description'];
    const customFieldKeys = this.getActiveCustomFields().map(f => f.key);
    const paymentColumns = ['editor', 'paymentAmount', 'paymentState'];
    
    this.displayedFlightColumns = [...baseColumns, ...customFieldKeys, ...paymentColumns];
  }

  getCustomFieldValue(flight: Flight, key: string): any {
    if (!flight.tandemSchoolData?.schoolCustomValues) {
      return null;
    }
    const customValue = flight.tandemSchoolData.schoolCustomValues.find(cv => cv.key === key);
    return customValue ? customValue.value : null;
  }

  formatCustomFieldValue(value: any, type: string): string {
    if (value === null || value === undefined) {
      return '';
    }
    
    switch (type) {
      case 'date':
        return this.datePipe.transform(value, 'dd.MM.yyyy') || '';
      case 'boolean':
        return value ? this.translate.instant('buttons.yes') : this.translate.instant('buttons.no');
      case 'number':
        return value.toString();
      case 'text':
      case 'dropdown':
      default:
        return value.toString();
    }
  }

  backButton() {
    this.backButtonClick.emit();
  }

  async archiveTandemPilot() {
    const confirmationMessage = this.translate.instant('tandemPilot.archiveTandemPilotMessage').replace("$REPLACE_NAME", `${this.tandemPilot?.user?.firstname} ${this.tandemPilot?.user?.lastname}`);
    if (!confirm(confirmationMessage)) {
      return;
    }

    if (!this.tandemPilot?.id) {
      return;
    }

    await firstValueFrom(this.schoolService.archiveTandemPilot(this.school?.id!, this.tandemPilot!));

    this.removeUserButtonClick.emit("deleted");
  }

  managePaymentModal(flight: Flight, paymentState: TandemSchoolPaymentState) {
    const dialogRef = this.dialog.open(PaymentFormDialogComponent, {
      width: '500px',
      data: { 
        paymentState
      },
      panelClass: 'fb-email-dialog-panel'
    });

    dialogRef.afterClosed().pipe(takeUntil(this.unsubscribe$)).subscribe(result => {
      if (result && this.school?.id && this.tandemPilot?.id) {
        const updated: Flight = {
          ...flight,
          tandemSchoolData: {
            paymentState: paymentState,
            paymentAmount: result.amount == undefined ? null : result.amount,
            paymentComment: result.comment == '' ? null : result.comment
          }
        };
        // A new flight in a new list: this runs from afterClosed, where only a
        // signal change re-renders the row.
        this.flights.update(flights => flights.map(f => f === flight ? updated : f));

        this.schoolService.validateTandemPilotFlightSchoolIdAndStudentId(
          this.school.id,
          this.tandemPilot,
          updated
        ).pipe(takeUntil(this.unsubscribe$))
          .subscribe(() => {
            this.loadFlights();
          });
      }
    });
  }

  exportPilotData() {
    const dialogRef = this.dialog.open(ExportDialogComponent, {
      width: '500px',
      data: {
        title: this.translate.instant('export.exportPilotData')
      },
      panelClass: 'fb-email-dialog-panel'
    });

    dialogRef.afterClosed().pipe(takeUntil(this.unsubscribe$)).subscribe(result => {
      if (result && this.school?.id && this.tandemPilot?.id) {
        const schoolId = this.school.id;
        const tandemPilotId = this.tandemPilot.id;
        const tandemPilot = this.tandemPilot;
        
        this.schoolService.getAllTandemPilotFlights(schoolId, tandemPilotId)
          .pipe(takeUntil(this.unsubscribe$))
          .subscribe(flightsResponse => {
            this.schoolService.getAllPassengerConfirmations(schoolId, tandemPilotId)
              .pipe(takeUntil(this.unsubscribe$))
              .subscribe(passengersResponse => {
                const customFields = this.getActiveCustomFields();
                this.exportService.exportTandemPilotData(
                  tandemPilot,
                  flightsResponse.entity || [],
                  passengersResponse.entity || [],
                  customFields,
                  result
                );
              });
          });
      }
    });
  }
}
