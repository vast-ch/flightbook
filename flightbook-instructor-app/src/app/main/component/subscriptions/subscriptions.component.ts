import { ChangeDetectionStrategy, Component, Inject, OnInit } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogContent, MatDialogTitle } from '@angular/material/dialog';
import { Appointment } from 'src/app/shared/domain/appointment';
import { Subscription } from 'src/app/shared/domain/subscription';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'app-subscriptions',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './subscriptions.component.html',
    styleUrls: ['./subscriptions.component.scss'],
    imports: [CdkScrollable, MatDialogContent, MatDialogTitle, MatIcon, TranslatePipe]
})
export class SubscriptionsComponent implements OnInit {

  appointment: Appointment;
  subscribed: Subscription[] = [];
  waitingList: Subscription[] = [];

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: any
  ) {
    this.appointment = data.appointment;
    if (this.appointment.maxPeople) {
      this.appointment.subscriptions.forEach((subscription: Subscription) => {
        if (subscription.waitingList) {
          this.waitingList.push(subscription);
        } else {
          this.subscribed.push(subscription);
        }
      })
    } else {
      this.subscribed = this.appointment.subscriptions;
    }
  }

  ngOnInit(): void {
  }

}
