import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSlideToggleChange, MatSlideToggle } from '@angular/material/slide-toggle';
import { firstValueFrom, Subject, takeUntil } from 'rxjs';
import { AccountService } from 'src/app/core/services/account.service';
import { SchoolService } from 'src/app/core/services/school.service';
import { CustomFieldDefinition } from 'src/app/shared/domain/school-config';
import { School } from 'src/app/shared/domain/school';
import { CustomFieldDialogComponent } from '../custom-field-dialog/custom-field-dialog.component';
import { CdkDragDrop, moveItemInArray, CdkDropList, CdkDragHandle, CdkDrag } from '@angular/cdk/drag-drop';
import { MatCard } from '@angular/material/card';
import { MatTable, MatColumnDef, MatHeaderCellDef, MatHeaderCell, MatCellDef, MatCell, MatHeaderRowDef, MatHeaderRow, MatRowDef, MatRow } from '@angular/material/table';
import { MatTooltip } from '@angular/material/tooltip';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
    selector: 'fb-tandem-config',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './tandem-config.component.html',
    styleUrls: ['./tandem-config.component.scss'],
    imports: [MatCard, MatTable, CdkDropList, MatColumnDef, MatHeaderCellDef, MatHeaderCell, MatCellDef, MatCell, CdkDragHandle, MatTooltip, MatIcon, MatSlideToggle, MatHeaderRowDef, MatHeaderRow, MatRowDef, MatRow, CdkDrag, TranslatePipe]
})
export class TandemConfigComponent implements OnInit, OnDestroy {

  school?: School;
  customFields = signal<CustomFieldDefinition[]>([]);
  displayedColumns: string[] = ['drag', 'label', 'type', 'disabled', 'edit'];

  unsubscribe$ = new Subject<void>();

  constructor(
    private schoolService: SchoolService,
    private accountService: AccountService,
    private dialog: MatDialog
  ) {}

  ngOnInit(): void {
    this.school = this.accountService.currentSelectedSchool;
    if (this.school) {
      this.loadCustomFields();
    }

    this.accountService.changeSelectedSchool$.pipe(takeUntil(this.unsubscribe$)).subscribe((school: School) => {
      this.school = school;
      this.loadCustomFields();
    });
  }

  ngOnDestroy() {
    this.unsubscribe$.next();
    this.unsubscribe$.complete();
  }

  loadCustomFields() {
    if (this.school?.configuration?.tandemModule?.flightConfig?.customFields) {
      this.customFields.set([...this.school.configuration.tandemModule.flightConfig.customFields]);
    } else {
      this.customFields.set([]);
    }
  }

  openCustomFieldForm(field?: CustomFieldDefinition) {
    let isNew = false;
    if (!field) {
      field = {
        key: '',
        label: '',
        type: 'text',
        required: false,
        disabled: false
      };
      isNew = true;
    }

    const dialogRef = this.dialog.open(CustomFieldDialogComponent, {
      data: {
        title: isNew ? 'tandemConfig.addField' : 'tandemConfig.editField',
        field: { ...field },
        isNew: isNew
      },
      width: '500px',
      panelClass: 'fb-email-dialog-panel'
    });

    dialogRef.afterClosed().pipe(takeUntil(this.unsubscribe$)).subscribe(response => {
      if (response?.event === 'save') {
        if (isNew) {
          this.addCustomField(response.value);
        } else {
          this.updateCustomField(response.value);
        }
      }
    });
  }

  addCustomField(field: CustomFieldDefinition) {
    // A new array: it runs from afterClosed, where only a signal change re-renders the table.
    this.customFields.update(fields => [...fields, field]);
    this.saveConfiguration();
  }

  async updateCustomField(updatedField: CustomFieldDefinition) {
    const index = this.customFields().findIndex(f => f.key === updatedField.key);
    if (index >= 0) {
      this.customFields.update(fields => fields.map((f, i) => i === index ? updatedField : f));
      await this.saveConfiguration();
    }
  }

  async toggleDisabled(event: MatSlideToggleChange, field: CustomFieldDefinition) {
    field.disabled = event.checked;
    await this.updateCustomField(field);
  }

  async saveConfiguration() {
    if (!this.school?.id || !this.school.configuration) {
      return;
    }

    // Ensure tandemModule exists
    if (!this.school.configuration.tandemModule) {
      this.school.configuration.tandemModule = { active: true };
    }

    // Ensure flightConfig exists
    if (!this.school.configuration.tandemModule.flightConfig) {
      this.school.configuration.tandemModule.flightConfig = { customFields: [] };
    }

    // Update custom fields
    this.school.configuration.tandemModule.flightConfig.customFields = [...this.customFields()];

    try {
      await firstValueFrom(
        this.schoolService.updateSchoolConfiguration(this.school.id, { tandemModule: this.school.configuration.tandemModule })
      );
      this.loadCustomFields();
    } catch (error) {
      console.error('Failed to save custom fields configuration:', error);
    }
  }

  getFieldTypeLabel(type: string): string {
    return `tandemConfig.types.${type}`;
  }

  drop(event: CdkDragDrop<CustomFieldDefinition[]>) {
    if (event.previousIndex === event.currentIndex) {
      return;
    }

    moveItemInArray(this.customFields(), event.previousIndex, event.currentIndex);
    this.saveConfiguration();
  }
}
