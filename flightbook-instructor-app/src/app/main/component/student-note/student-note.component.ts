import { ChangeDetectionStrategy, Component, Input, OnChanges, OnDestroy, OnInit, SimpleChanges, ViewChild, signal } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { MatPaginator } from '@angular/material/paginator';
import { finalize, Subject, Subscription, takeUntil } from 'rxjs';
import { StudentService } from 'src/app/core/services/student.service';
import { Note } from 'src/app/shared/domain/note';
import { PagerEntity } from 'src/app/shared/domain/pagerEntity';
import { Student } from 'src/app/shared/domain/student';
import moment from 'moment';
import { MatFormField, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatDatepickerInput, MatDatepickerToggle, MatDatepicker } from '@angular/material/datepicker';
import { MatTooltip } from '@angular/material/tooltip';
import { MatIcon } from '@angular/material/icon';
import { DatePipe } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'fb-student-note',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './student-note.component.html',
    styleUrls: ['./student-note.component.scss'],
    imports: [ReactiveFormsModule, MatFormField, MatLabel, MatInput, MatDatepickerInput, MatDatepickerToggle, MatSuffix, MatDatepicker, MatTooltip, MatIcon, MatPaginator, DatePipe, TranslatePipe]
})
export class StudentNoteComponent implements OnDestroy, OnChanges {
  @Input()
  student: Student | undefined;

  @ViewChild('paginator') paginator: MatPaginator | undefined;

  // Signals: student-detail opens the form by calling addNote(), from its own template.
  displayAddNote = signal(false);
  form: UntypedFormGroup;
  notes = signal<Note[]>([]);
  notesPagerEntity = signal(new PagerEntity<Note[]>);
  mode = signal<'new' | 'edit'>('new');
  loading = signal(false);
  private notesSubscription: Subscription | undefined;

  unsubscribe$ = new Subject<void>();

  constructor(
    private fb: UntypedFormBuilder,
    private studentService: StudentService
  ) {
    this.form = this.updateFormGroup();
  }

  ngOnChanges(changes: SimpleChanges) {
    // The same student again (the page's refreshed statistics) keeps its notes and page.
    if (changes['student'] && changes['student'].currentValue && changes['student'].previousValue?.id !== changes['student'].currentValue.id) {
      // Another student: drop the previous one's notes so they never show under the new name.
      this.notes.set([]);
      this.notesPagerEntity.set(new PagerEntity<Note[]>);
      this.loadStudentNotes(changes['student'].currentValue.id!);
    }
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

  loadStudentNotes(studentId: number, offset: number | undefined = undefined, limit = 5) {
    if (!offset && this.paginator) {
      this.paginator.pageIndex = 0;
    }

    // The newest request wins, so a fast student switch can't show an older student's notes.
    this.notesSubscription?.unsubscribe();
    this.loading.set(true);
    this.notesSubscription = this.studentService.getNotesByStudentId({ limit, offset }, studentId).pipe(
      takeUntil(this.unsubscribe$),
      finalize(() => this.loading.set(false))
    ).subscribe((pagerEntity: PagerEntity<Note[]>) => {
      this.notesPagerEntity.set(pagerEntity);
      this.notes.set(pagerEntity.entity ?? []);
    });
  }

  addNote() {
    this.mode.set('new');
    this.updateFormGroup();
    this.displayAddNote.set(true);
  }

  cancelAddNote() {
    this.displayAddNote.set(false);
  }

  handleNotePage(event: any) {
    let offset = event.pageIndex * event.pageSize;
    this.loadStudentNotes(this.student?.id!, offset, event.pageSize);
  }

  saveNote() {
    if (this.form.valid) {
      // Convert local date to UTC date (preserving the date components)
      const dateValue = this.form.get('date')?.value;
      const localDate = moment(dateValue);
      const utcDate = moment.utc({
        year: localDate.year(),
        month: localDate.month(),
        date: localDate.date()
      });

      if (this.mode() == 'new') {
        const note = new Note();
        note.date = utcDate.toDate();
        note.title = this.form.get('title')?.value;
        note.text = this.form.get('text')?.value;
        this.studentService.postNotesByStudentId(this.student?.id!, note).pipe(takeUntil(this.unsubscribe$)).subscribe((note: Note) => {
          this.loadStudentNotes(this.student?.id!);
        });
      } else {
          const note = this.notes().find((note: Note) => note.id == this.form.get('id')?.value);
          if (note){
            note.date = utcDate.toDate();
            note.title = this.form.get('title')?.value;
            note.text = this.form.get('text')?.value;
            this.studentService.putNotesByStudentId(this.student?.id!, note).pipe(takeUntil(this.unsubscribe$)).subscribe((note: Note) => {
              this.loadStudentNotes(this.student?.id!);
            });
          }
      }
      this.displayAddNote.set(false);
    }
  }

  editNote(note: Note) {
    this.mode.set('edit');
    this.updateFormGroup(note);
    this.displayAddNote.set(true);
  }

  isEditingNote(note: Note): boolean {
    return this.displayAddNote() && this.mode() === 'edit' && this.form.get('id')?.value === note.id;
  }

  private updateFormGroup(note?: Note) {
    if (!note) {
      note = new Note();
      note.date = new Date();
    }
    
    this.form = this.fb.group({
      id: [note.id, Validators.nullValidator],
      date: [note.date, Validators.required],
      title: [note.title, Validators.nullValidator],
      text: [note.text, Validators.required],
    });
    return this.form;
  }

  removeNote(note: Note) {
    this.studentService.removeNoteByStudentId(note?.id!, this.student?.id!).pipe(takeUntil(this.unsubscribe$)).subscribe(() => {
      this.loadStudentNotes(this.student?.id!);
    });
  }
}
