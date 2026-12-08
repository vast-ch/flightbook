import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, Signal, SimpleChanges, ViewChild, signal } from '@angular/core';
import { MatPaginator } from '@angular/material/paginator';
import { MatTable, MatColumnDef, MatHeaderCellDef, MatHeaderCell, MatCellDef, MatCell, MatHeaderRowDef, MatHeaderRow, MatRowDef, MatRow } from '@angular/material/table';
import { MatSlideToggleChange, MatSlideToggle } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { finalize, firstValueFrom, Subject, Subscription, takeUntil } from 'rxjs';
import { DeviceSizeService } from 'src/app/core/services/device-size.service';
import { PdfExportService } from 'src/app/core/services/pdf-export.service';
import { PdfOpenService } from 'src/app/core/services/pdf-open.service';
import { StudentService } from 'src/app/core/services/student.service';
import { ControlSheet } from 'src/app/shared/domain/control-sheet';
import { EmergencyContact } from 'src/app/shared/domain/emergency-contact';
import { Flight } from 'src/app/shared/domain/flight';
import { FlightValidationState } from 'src/app/shared/domain/flight-validation-state';
import { PagerEntity } from 'src/app/shared/domain/pagerEntity';
import { School } from 'src/app/shared/domain/school';
import { Student } from 'src/app/shared/domain/student';
import { ArchiveStudentDialogComponent } from '../archive-student-dialog/archive-student-dialog.component';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatCard } from '@angular/material/card';
import { LevelComponent } from '../level/level.component';
import { ControlSheetComponent } from '../control-sheet/control-sheet.component';
import { StudentNoteComponent } from '../student-note/student-note.component';
import { MatTooltip } from '@angular/material/tooltip';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { NgClass, DatePipe } from '@angular/common';
import { HoursFormatPipe } from '../../../shared/pipes/hours-format/hours-format.pipe';

@Component({
    selector: 'fb-student-detail',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './student-detail.component.html',
    styleUrls: ['./student-detail.component.scss'],
    imports: [MatIconButton, MatIcon, MatSlideToggle, MatCard, LevelComponent, ControlSheetComponent, StudentNoteComponent, MatTooltip, MatTable, MatColumnDef, MatHeaderCellDef, MatHeaderCell, MatCellDef, MatCell, ReactiveFormsModule, FormsModule, MatHeaderRowDef, MatHeaderRow, MatRowDef, MatRow, NgClass, MatPaginator, DatePipe, TranslatePipe, HoursFormatPipe]
})
export class StudentDetailComponent implements OnInit, OnChanges, OnDestroy {
  @Input()
  student: Student | undefined;

  @Input()
  school: School | undefined;

  /** The student list is loading and no student is known yet: show the whole-page skeleton. */
  @Input()
  loading = false;

  flightsLoading = signal(false);
  emergencyLoading = signal(false);
  /** Placeholder rows for the flights table skeleton. */
  readonly skeletonFlightRows = [0, 1, 2, 3, 4];
  readonly skeletonTiles = [0, 1, 2, 3, 4, 5];
  private flightsSubscription: Subscription | undefined;
  private emergencySubscription: Subscription | undefined;

  @Output() backButtonClick = new EventEmitter();

  @Output() removeUserButtonClick = new EventEmitter();
  @Output() validateFlightsButtonClick = new EventEmitter();

  flights = signal<Flight[]>([]);
  flightPagerEntity = signal(new PagerEntity<Flight[]>);
  @ViewChild('paginator') paginator: MatPaginator | undefined;

  displayedColumns: string[] = ['nb', 'date', 'start', 'landing', 'glider', 'time', 'km', 'description', 'instructor', 'alone'];
  emergencyContact = signal(new EmergencyContact());
  @ViewChild('table') table: MatTable<Flight> | undefined;
  unsubscribe$ = new Subject<void>();

  readonly FlightValidationState = FlightValidationState;

  // For reject comment modal
  showRejectCommentBox = false;
  rejectComment: string = '';
  flightToReject: Flight | null = null;

  get isMobile(): Signal<boolean> {
    return this.deviceSize.isMobile;
  }

  constructor(
    private studentService: StudentService,
    private deviceSize: DeviceSizeService,
    private translate: TranslateService,
    private pdfExportService: PdfExportService,
    private pdfOpenService: PdfOpenService,
    private snackBar: MatSnackBar,
    private dialog: MatDialog,
    private cdr: ChangeDetectorRef
  ) { }

  ngOnInit(): void { }

  /** Number of the three Level cells (start/maneuver/landing) that have a rating > 0.
   *  Drives the "n/3" summary in the Level card header. */
  levelRatedCount(): number {
    const level = this.student?.controlSheet?.level;
    if (!level) {
      return 0;
    }
    return [level.start, level.maneuver, level.landing].filter((value) => (value || 0) > 0).length;
  }

  /** Mirrors students.component's isExamReady() - kept in sync manually since each
   *  operates on a different Student reference (list item vs. selected student). */
  isExamReady(): boolean {
    const statistic = this.student?.statistic;
    return !!(
      statistic?.nbFlights && statistic.nbFlights >= 50 &&
      statistic?.nbStartplaces && statistic.nbStartplaces >= 5 &&
      statistic?.nbLandingplaces && statistic.nbLandingplaces >= 5 &&
      statistic?.nbFlightsAlone && statistic.nbFlightsAlone >= 1 &&
      this.student?.controlSheet?.passTheoryExam
    );
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

  ngOnChanges(changes: SimpleChanges) {
    // The same student again is the page's refreshed statistics: flights, page and the
    // open reject box stay as they are.
    if (changes['student'] && changes['student'].currentValue && changes['student'].previousValue?.id !== changes['student'].currentValue.id) {
      this.closeRejectCommentBox();
      // Another student: drop the previous one's data so it never shows under the new name.
      this.flights.set([]);
      this.flightPagerEntity.set(new PagerEntity<Flight[]>);
      this.loadStudentFLights(changes['student'].currentValue.id);
      this.loadEmergencyContact(changes['student'].currentValue.id);
    }

    // Columns depend on both the school config and whether the student is archived
    if (changes['school'] || changes['student']) {
      this.updateDisplayedColumns();
    }
  }

  private updateDisplayedColumns() {
    const baseColumns = ['nb', 'date', 'start', 'landing', 'glider', 'time', 'km', 'description', 'instructor', 'alone'];

    if (!this.school?.configuration?.schoolModule?.validateFlights) {
      this.displayedColumns = baseColumns;
    } else if (this.student?.isArchived) {
      // Archived students are read-only: keep the validation state, drop the actions
      this.displayedColumns = [...baseColumns, 'validationState'];
    } else {
      // Validation actions go FIRST (mockup), validation state stays LAST
      this.displayedColumns = ['validationButton', ...baseColumns, 'validationState'];
    }
  }

  loadStudentFLights(studentId: number, offset: number | undefined = undefined, limit = 20) {
    if (!offset && this.paginator) {
      this.paginator.pageIndex = 0;
    }

    // The newest request wins, so a fast student switch can't show an older student's flights.
    this.flightsSubscription?.unsubscribe();
    this.flightsLoading.set(true);
    this.flightsSubscription = this.studentService.getFlightsByStudentId({ limit, offset }, studentId).pipe(
      takeUntil(this.unsubscribe$),
      finalize(() => this.flightsLoading.set(false))
    ).subscribe((pagerEntity: PagerEntity<Flight[]>) => {
      this.flightPagerEntity.set(pagerEntity);
      this.flights.set(pagerEntity.entity ?? []);
    });
  }

  private loadEmergencyContact(studentId: number) {
    this.emergencySubscription?.unsubscribe();
    // Reset first: a student without a contact must not keep showing the previous student's.
    this.emergencyContact.set(new EmergencyContact());
    this.emergencyLoading.set(true);
    this.emergencySubscription = this.studentService.getEmergencyContactsByStudentId(studentId).pipe(
      takeUntil(this.unsubscribe$),
      finalize(() => this.emergencyLoading.set(false))
    ).subscribe((emergencyContacts: EmergencyContact[]) => {
      if (emergencyContacts?.length > 0) {
        this.emergencyContact.set(emergencyContacts[0]);
      }
    });
  }

  handleFlightPage(event: any) {
    this.closeRejectCommentBox();
    let offset = event.pageIndex * event.pageSize;
    if (this.student?.id) {
      // The table shows the skeleton rows until the new page arrives.
      this.flights.set([]);
      this.loadStudentFLights(this.student?.id, offset, event.pageSize);
    }
  }

  saveControlSheet(controlSheet?: ControlSheet) {
    if (!this.student?.id || !controlSheet) {
      return;
    }
    this.studentService.postControlSheetByStudentId(this.student?.id, controlSheet).pipe(takeUntil(this.unsubscribe$)).subscribe((controlSheet: ControlSheet) => {
      this.student!.controlSheet = controlSheet;
      this.cdr.markForCheck();
    });
  }

  backButton() {
    this.backButtonClick.emit();
  }

  async archiveStudent() {
    if (!this.student?.id) {
      return;
    }

    const studentName = `${this.student?.user?.firstname} ${this.student?.user?.lastname}`;
    const dialogRef = this.dialog.open(ArchiveStudentDialogComponent, {
      data: {
        studentName: studentName
      },
      width: "500px"
    });

    dialogRef.afterClosed().subscribe(async (response) => {
      if (response?.event === "confirm" && this.student?.id) {
        await firstValueFrom(this.studentService.archiveStudent(this.student.id));
        await firstValueFrom(this.studentService.changeStudentAppointmentAccess(this.student, response.isAppointmentActive));
        this.removeUserButtonClick.emit("deleted");
      }
    });
  }

  async printFlightbook() {
    if (!this.student?.user) {
      return;
    }

    if (this.flights().length == 0) {
      this.snackBar.open(this.translate.instant('message.noFlight'), this.translate.instant('buttons.done'), {
        horizontalPosition: 'center',
        verticalPosition: 'top',
      });
      return;
    }

    const flights = await firstValueFrom(this.studentService.getFlightsByStudentId({ limit: 2000 }, this.student?.id!))

    if (this.school?.configuration?.schoolModule?.validateFlights) {
      flights.entity = flights.entity!.filter((flight: Flight) => flight.validation?.state == FlightValidationState.VALIDATED);
    }
    // We revert to have the oldest flight at position 1
    flights.entity = flights.entity?.reverse();
    const pdf = await this.pdfExportService.generatePdf(flights.entity!, this.student.user);
    const name = [this.student.user.firstname, this.student.user.lastname].filter(Boolean).join('-');
    this.pdfOpenService.open(pdf, `${name || 'student'}-flightbook.pdf`);
  }

  changeAloneValue(flight: Flight) {
    this.studentService.putFlightByStudentId(this.student?.id!, flight).pipe(takeUntil(this.unsubscribe$)).subscribe((flight: Flight) => {
      if (flight.shvAlone) {
        if (!this.student!.statistic!.nbFlightsAlone) {
          this.student!.statistic!.nbFlightsAlone = 0;
        }
        this.student!.statistic!.nbFlightsAlone++;
      } else if (this.student?.statistic?.nbFlightsAlone) {
        this.student!.statistic!.nbFlightsAlone--;
      }
      this.cdr.markForCheck();
      
      this.snackBar.open(this.translate.instant('message.changeSaved'), this.translate.instant('buttons.done'), {
        horizontalPosition: 'center',
        verticalPosition: 'top',
        duration: 2000
      });
    });
  }

  validateFlight(flight: Flight) {
    flight.validation = {
      state: FlightValidationState.VALIDATED
    }
    this.changeValidationValue(flight);
  }

  rejectFlight(flight: Flight) {
    this.flightToReject = flight;
    this.rejectComment = '';
    this.showRejectCommentBox = true;
    this.table?.renderRows();
  }

  submitRejectComment() {
    if (this.flightToReject) {
      this.flightToReject.validation = {
        state: FlightValidationState.REJECTED,
        comment: this.rejectComment != '' ? this.rejectComment : undefined
      };
      this.changeValidationValue(this.flightToReject);
    }
    this.closeRejectCommentBox();
  }

  closeRejectCommentBox() {
    this.showRejectCommentBox = false;
    this.rejectComment = '';
    this.flightToReject = null;
    this.table?.renderRows();
  }

  isRejectRow = (_index: number, row: Flight): boolean => {
    return this.showRejectCommentBox && this.flightToReject === row;
  };

  private changeValidationValue(flight: Flight) {
    this.studentService.validateFlightSchoolIdAndStudentId(this.student?.id!, this.school?.id!, flight).pipe(takeUntil(this.unsubscribe$)).subscribe((updatedFlight: Flight) => {
      flight.validation = updatedFlight.validation;
      this.cdr.markForCheck();
      this.snackBar.open(this.translate.instant('message.changeSaved'), this.translate.instant('buttons.done'), {
        horizontalPosition: 'center',
        verticalPosition: 'top',
        duration: 2000
      });
      this.validateFlightsButtonClick.emit("validated");
    });
  }

  validateAllFlights() {
    this.studentService.validateAllFlightsBySchoolIdAndStudentId(this.student?.id!, this.school?.id!).pipe(takeUntil(this.unsubscribe$)).subscribe(() => {
      this.loadStudentFLights(this.student?.id!);
      this.snackBar.open(this.translate.instant('message.changeSaved'), this.translate.instant('buttons.done'), {
        horizontalPosition: 'center',
        verticalPosition: 'top',
        duration: 2000
      });
      this.validateFlightsButtonClick.emit("validatedAll");
    });
  }

  /**
   * Checks if a flight is validated
   */
  isFlightValidated(flight: Flight): boolean {
    if (!flight.validation) {
      return false;
    }
    if (flight.validation.state === FlightValidationState.REJECTED ||
      flight.validation.state === FlightValidationState.VALIDATED) {
      return true;
    }
    return false;
  }

  async changeStudentIsTandem(event: MatSlideToggleChange) {
    if (this.student) {
      this.student.isTandem = event.checked;
      await firstValueFrom(this.studentService.tandemStudent(this.student));
    }
  }

  async changeStudentIsAppointmentActive(event: MatSlideToggleChange) {
    if (this.student) {
      await firstValueFrom(this.studentService.changeStudentAppointmentAccess(this.student, event.checked));
    }
  }
}
