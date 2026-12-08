import { ChangeDetectionStrategy, Component, OnInit, signal } from '@angular/core';
import { Router, RouterLinkActive, RouterLink, RouterOutlet } from '@angular/router';
import { Subject, takeUntil } from 'rxjs';
import { AccountService } from '../core/services/account.service';
import { School } from '../shared/domain/school';
import { User } from '../shared/domain/user';
import { MatDialog } from '@angular/material/dialog';
import { PasswordComponent } from '../account/password/password.component';
import { InstructorExportComponent } from './component/instructor-export/instructor-export.component';
import { MatToolbar } from '@angular/material/toolbar';
import { MatIcon } from '@angular/material/icon';
import { MatMenuTrigger, MatMenu, MatMenuItem } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { MatSidenavContainer, MatSidenav, MatSidenavContent } from '@angular/material/sidenav';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'app-main',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './main.component.html',
    styleUrls: ['./main.component.scss'],
    imports: [MatToolbar, MatIcon, RouterLinkActive, RouterLink, MatMenuTrigger, MatTooltip, MatMenu, MatMenuItem, MatSidenavContainer, MatSidenav, MatSidenavContent, RouterOutlet, TranslatePipe]
})
export class MainComponent implements OnInit {

  unsubscribe$ = new Subject<void>();
  schools = signal<School[] | undefined>(undefined);
  selectedSchool = signal<School | undefined>(undefined);
  currentUser = signal<User | undefined>(undefined);

  get hasSeveralSchools(): boolean {
    return (this.schools()?.length ?? 0) > 1;
  }

  constructor(
    private accountService: AccountService,
    private router: Router,
    private dialog: MatDialog
  ) { }

  ngOnInit(): void {
    this.accountService.getSchools().pipe(takeUntil(this.unsubscribe$)).subscribe((schools: School[]) => {
      this.schools.set(schools);
      if (schools.length == 0){
        this.router.navigate(['no-school']);
      }
      this.selectedSchool.set(schools[0]);
      this.accountService.setCurrentSchool(schools[0]);
    })

    const cachedUser = this.accountService.currentUser$();
    if (cachedUser) {
      this.currentUser.set(cachedUser);
    } else {
      this.accountService.currentUser().pipe(takeUntil(this.unsubscribe$)).subscribe((user: User) => {
        this.currentUser.set(user);
      });
    }
  }

  get accountInitials(): string {
    const user = this.currentUser();
    const first = user?.firstname?.charAt(0) ?? '';
    const last = user?.lastname?.charAt(0) ?? '';
    return (first + last).toUpperCase();
  }

  openPasswordDialog(): void {
    const dialogRef = this.dialog.open(PasswordComponent, {
      width: '700px'
    });
  }

  openExportDialog(): void {
    const dialogRef = this.dialog.open(InstructorExportComponent, {
      width: '500px',
      data: { schools: this.schools() },
      panelClass: 'fb-email-dialog-panel'
    });
  }

  logout() {
    this.accountService.logout().pipe(takeUntil(this.unsubscribe$)).subscribe(resp => {
      // TODO error handling
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      this.router.navigate(['login']);
    });
  }

  switchSchool(school: School) {
    this.selectedSchool.set(school);
    this.accountService.setCurrentSchool(school);
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

}
