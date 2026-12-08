import { ChangeDetectionStrategy, Component, Inject } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA, MatDialogTitle, MatDialogContent, MatDialogActions } from '@angular/material/dialog';
import { AppointmentType } from 'src/app/shared/domain/appointment-type-dto';
import { User } from 'src/app/shared/domain/user';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { MatFormField, MatLabel, MatError } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatSelect } from '@angular/material/select';
import { MatOption } from '@angular/material/core';
import { MatButton } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'app-appointment-type-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './appointment-type-dialog.component.html',
    styleUrls: ['./appointment-type-dialog.component.scss'],
    imports: [MatDialogTitle, CdkScrollable, MatDialogContent, ReactiveFormsModule, MatFormField, MatLabel, MatInput, MatError, MatSelect, MatOption, MatDialogActions, MatButton, TranslatePipe]
})
export class AppointmentTypeDialogComponent {

  form: UntypedFormGroup;
  title: string;
  appointmentType: AppointmentType;

  constructor(
    private fb: UntypedFormBuilder,
    public dialogRef: MatDialogRef<AppointmentTypeDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: any) {
      this.title = data.title;
      // A copy: the page's list must not change behind its back. The page puts
      // the saved copy into its list itself, which is what re-renders the row.
      this.appointmentType = structuredClone(data.type);
      // Convert deadlineOffsetHours to days and hours
      const totalHours = this.appointmentType.deadlineOffsetHours || 0;
      const days = Math.floor(totalHours / 24);
      const hours = totalHours % 24;

      this.form = this.fb.group({
        name: [this.appointmentType.name, Validators.required],
        meetingPoint: [this.appointmentType.meetingPoint, Validators.nullValidator],
        maxPeople: [this.appointmentType.maxPeople, Validators.nullValidator],
        color: [this.appointmentType.color || "#3880ff", Validators.nullValidator],
        instructor: [this.appointmentType.instructor?.email, Validators.nullValidator],
        time: [this.appointmentType.time, Validators.nullValidator],
        deadlineDays: [days > 0 ? days : null, Validators.nullValidator],
        deadlineHours: [hours > 0 ? hours : null, Validators.nullValidator],
      });
    }

  onCancel() {
    this.dialogRef.close({ event: "cancel" });
  }

  onSave() {
    if (this.form.valid) {

      if (!this.appointmentType.instructor) {
        this.appointmentType.instructor = new User();
      }

      this.appointmentType.name = this.form.get('name')?.value
      this.appointmentType.meetingPoint = this.form.get('meetingPoint')?.value
      this.appointmentType.maxPeople = this.form.get('maxPeople')?.value
      this.appointmentType.color = this.form.get('color')?.value
      const time = this.form.get('time')?.value;
      if (time === "") {
        this.appointmentType.time = undefined;
      } else {
        this.appointmentType.time = time;
      }
      // Convert days and hours back to total hours
      const days = this.form.get('deadlineDays')?.value || 0;
      const hours = this.form.get('deadlineHours')?.value || 0;
      const totalHours = (days * 24) + hours;
      this.appointmentType.deadlineOffsetHours = totalHours > 0 ? totalHours : null
      this.appointmentType.instructor.email = this.form.get("instructor")?.value;

      this.dialogRef.close({
        event: "save",
        value: this.appointmentType
      });
    }
  }

}
