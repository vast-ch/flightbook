import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnDestroy, OnInit, Output, SimpleChanges, signal } from '@angular/core';
import { UntypedFormBuilder, UntypedFormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { Subject, takeUntil } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { User } from 'src/app/shared/domain/user';
import { MatIcon } from '@angular/material/icon';
import { MatFormField, MatLabel, MatSuffix, MatError } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { PhoneNumberComponent } from '../../main/component/phone-number/phone-number.component';
import { MatTooltip } from '@angular/material/tooltip';
import { MatButton } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'fb-user-register',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './user-register.component.html',
    styleUrls: ['./user-register.component.scss'],
    imports: [ReactiveFormsModule, MatIcon, MatFormField, MatLabel, MatInput, MatSuffix, MatError, PhoneNumberComponent, MatTooltip, MatButton, TranslatePipe]
})
export class UserRegisterComponent implements OnInit, OnDestroy {
  @Input() email: string | undefined;

  @Output() loginEvent = new EventEmitter<boolean>();

  unsubscribe$ = new Subject<void>();

  form: UntypedFormGroup;
  registerInvalid = signal(false);
  showPassword = false;

  constructor(
    private fb: UntypedFormBuilder,
    private accountService: AccountService
  ) {
    this.form = this.fb.group({
      firstname: ['', Validators.required],
      lastname: ['', Validators.required],
      email: [this.email, Validators.email],
      password: ['', Validators.required],
      phone: ['', Validators.nullValidator]
    });
  }

  ngOnInit(): void {
  }

  ngOnChanges(changes: SimpleChanges) {
    this.form.setValue({
      firstname: '',
      lastname: '',
      email: this.email,
      password: '',
      phone: ''
    })

    if (this.email) {
      this.form.controls["email"].disable();
    }
  }

  onSubmit() {
    this.registerInvalid.set(false);
    if (this.form.valid) {
      const user = new User();
      user.email = this.form.get('email')?.value;
      user.firstname = this.form.get('firstname')?.value;
      user.lastname = this.form.get('lastname')?.value;
      user.password = this.form.get('password')?.value;
      user.phone = this.form.get('phone')?.value || null;

      const loginData = {
        email: this.form.get('email')?.value,
        password: this.form.get('password')?.value
      };

      this.accountService.register(user).pipe(takeUntil(this.unsubscribe$)).subscribe({
        next: async resp => {
          this.accountService.login(loginData).pipe(takeUntil(this.unsubscribe$)).subscribe({
            next: async resp => {
              localStorage.setItem('access_token', resp.access_token);
              localStorage.setItem('refresh_token', resp.refresh_token);
              this.loginEvent.emit(true);
            }
          })
        },
        error: async (error: any) => {
          if (error.status === 409) {
            this.registerInvalid.set(true);
          }
          this.loginEvent.emit(false);
        }
      })
    }
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

}
