import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, OnChanges, SimpleChanges, inject, signal } from '@angular/core';
import { AlertController, ModalController, IonButton, IonInput, IonTextarea, IonModal, IonContent, IonDatetime, IonToggle, IonIcon, IonSelectOption, IonSelect } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronForward, cubeOutline } from 'ionicons/icons';
import IGCParser from 'igc-parser';
import { FlightValidationState } from 'src/app/flight/shared/flight-validation-state';
import { TandemSchoolPaymentState } from 'src/app/flight/shared/tandem-school-payment-state';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import moment from 'moment';
import { NgForm, FormsModule } from '@angular/forms';
import { Place } from 'src/app/place/shared/place.model';
import { Flight } from 'src/app/flight/shared/flight.model';
import { Glider } from 'src/app/glider/shared/glider.model';
import { TandemSchoolData } from 'src/app/flight/shared/tandem-school-data.model';
import { DatePipe } from '@angular/common';
import { GliderSelectComponent } from '../../shared/components/glider-select/glider-select.component';
import { AutocompleteComponent } from '../autocomplete/autocomplete.component';
import { IgcMapComponent } from '../../shared/components/igc-map/igc-map.component';
import { School, CustomFieldDefinition } from 'src/app/school/shared/school.model';
// Pure and Cesium-free - the viewer itself is imported dynamically in openViewer3d().
import { trackIntersectsSwitzerland } from '../../shared/components/igc-viewer/core/swiss-bounds';

@Component({
    selector: 'flight-form',
    templateUrl: 'flight-form.html',
    styleUrls: ['./flight-form.scss'],
    imports: [
        FormsModule,
        GliderSelectComponent,
        AutocompleteComponent,
        IgcMapComponent,
        DatePipe,
        TranslatePipe,
        IonButton,
        IonInput,
        IonTextarea,
        IonModal,
        IonContent,
        IonDatetime,
        IonToggle,
        IonIcon,
        IonSelect,
        IonSelectOption
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FlightFormComponent implements OnInit, OnChanges {

    @Input()
    flight: Flight;
    @Input()
    gliders: Glider[];
    @Input()
    schools: School[];
    @Input()
    tandemSchools: School[];
    @Input()
    igcFileEdit: any;
    @Input()
    set igcFile(value: string) {
        this.igcFileValue = value;
        this.viewer3dAvailable.set(FlightFormComponent.coveredBy3dViewer(value));
    }
    get igcFile(): string {
        return this.igcFileValue;
    }
    private igcFileValue: string;

    /** The 3D viewer only has swisstopo data: offered for tracks touching Switzerland. */
    readonly viewer3dAvailable = signal(false);
    private modalCtrl = inject(ModalController);

    @Output()
    saveFlight = new EventEmitter<Flight>();

    // Exposed for the status banners
    public FlightValidationState = FlightValidationState;
    public TandemSchoolPaymentState = TandemSchoolPaymentState;

    searchStart: string;
    searchLanding: string;
    progress: number;
    uploadSuccessful = false;
    language;
    customFieldValues: { [key: string]: any } = {};
    /**
     * Cached result of getActiveCustomFields(), refreshed only where its
     * inputs actually change - the template used to call the method itself
     * (twice per render, filtering + re-finding each disabled field's value
     * every time), which reran on every change-detection pass.
     */
    public activeCustomFields: CustomFieldDefinition[] = [];

    constructor(
        private alertController: AlertController,
        private translate: TranslateService
    ) {
        this.language = this.translate.getCurrentLang();
        addIcons({ chevronForward, cubeOutline });
    }

    async ngOnInit() {
        if (!this.flight.start) {
            this.flight.start = new Place();
        }

        if (!this.flight.landing) {
            this.flight.landing = new Place();
        }

        if (this.flight.tandemSchoolData === null || this.flight.tandemSchoolData === undefined) {
            this.flight.tandemSchoolData = new TandemSchoolData();
        }

        this.initializeCustomValues();
        this.getActiveCustomFields();
    }

    ngOnChanges(changes: SimpleChanges) {
        if (changes['flight'] && this.flight) {
            this.initializeCustomValues();
            this.getActiveCustomFields();
        }
    }

    /**
     * The component class is imported here, on demand, so neither this form's
     * chunk nor anything before it pulls in the viewer - and the viewer in turn
     * only loads Cesium once it opens.
     */
    async openViewer3d() {
        const { IgcViewerComponent } = await import('../../shared/components/igc-viewer/igc-viewer.component');
        const modal = await this.modalCtrl.create({
            component: IgcViewerComponent,
            componentProps: { igcFile: this.igcFile },
            // Fullscreen, and deliberately not a card/sheet modal (no
            // presentingElement, no breakpoints): those dismiss on a downward
            // swipe, and here every drag belongs to the camera.
            cssClass: 'fb-viewer3d-modal',
        });
        await modal.present();
    }

    private static coveredBy3dViewer(igc: string): boolean {
        if (typeof igc !== 'string' || !igc) {
            return false;
        }
        try {
            return trackIntersectsSwitzerland(IGCParser.parse(igc, { lenient: true }).fixes);
        } catch {
            return false;
        }
    }

    async submitForm({ valid }: NgForm) {
        // Ensure boolean fields are initialized before validation
        this.ensureBooleanFieldsInitialized();
        
        const customFieldsValid = this.validateCustomFields();
        
        if (valid && customFieldsValid) {
            this.formatDate();
            this.saveFlight.emit(this.flight);
        } else {
            await this.showAlert();
        }
    }
    
    private validateCustomFields(): boolean {
        const activeFields = this.getActiveCustomFields();
        
        for (const field of activeFields) {
            if (field.required && !field.disabled) {
                const value = this.getCustomFieldValue(field.key);

                // For boolean fields, false is a valid value
                if (field.type === 'boolean') {
                    if (value === null || value === undefined) {
                        return false;
                    }
                    continue;
                }
                
                // For other fields, check for empty values
                if (value === null || value === undefined || value === '') {
                    return false;
                }
            }
        }
        
        return true;
    }

    private async showAlert() {
        const alert = await this.alertController.create({
            header: this.translate.instant('message.errortitle'),
            message: this.translate.instant('message.mendatoryFields'),
            buttons: [this.translate.instant('buttons.done')]
        });
        await alert.present();
    }

    private formatDate() {
        const validNumber = !Number.isNaN(Date.parse(this.flight.time));
        if (validNumber) {
            this.flight.time = moment(this.flight.time).format('HH:mm:ss');
        }
    }

    setDefaultTime() {
        if (!this.flight.time) {
            this.flight.time = "00:00"
        }
    }

    cancelButton() {
        this.flight.time = null;
    }

    setFilteredStart(event: any) {
        this.searchStart = event.target.value;
    }

    setFilteredLanding(event: any) {
        this.searchLanding = event.target.value;
    }

    setStartInput(event: any) {
        this.flight.start.name = event.name;
    }

    setLandingInput(event: any) {
        this.flight.landing.name = event.name;
    }

    clearSchoolButton() {
        this.flight.tandemSchoolData.tandemSchool = null;
        this.flight.tandemSchoolData.schoolCustomValues = [];
        this.getActiveCustomFields();
    }

    onTandemSchoolChange() {
        this.flight.tandemSchoolData.schoolCustomValues = [];
        this.initializeCustomValues();
        this.getActiveCustomFields();
    }

    compareSchools(school1: School, school2: School): boolean {
        return school1 && school2 ? school1.id === school2.id : school1 === school2;
    }

    getActiveCustomFields(): CustomFieldDefinition[] {
        if (!this.flight.tandemSchoolData?.tandemSchool?.configuration?.tandemModule?.flightConfig?.customFields) {
            this.activeCustomFields = [];
            return this.activeCustomFields;
        }

        const fields = this.flight.tandemSchoolData.tandemSchool.configuration.tandemModule.flightConfig.customFields;

        this.activeCustomFields = fields.filter(field => {
            if (!field.disabled) {
                return true;
            }

            const existingValue = this.getCustomFieldValue(field.key);
            return existingValue !== null && existingValue !== undefined;
        });
        return this.activeCustomFields;
    }

    getCustomFieldValue(key: string): any {
        if (!this.flight.tandemSchoolData?.schoolCustomValues) {
            return null;
        }
        
        const customValue = this.flight.tandemSchoolData.schoolCustomValues.find(cv => cv.key === key);
        return customValue ? customValue.value : null;
    }

    setCustomFieldValue(key: string, value: any): void {
        if (!this.flight.tandemSchoolData) {
            this.flight.tandemSchoolData = new TandemSchoolData();
        }
        
        if (!this.flight.tandemSchoolData.schoolCustomValues) {
            this.flight.tandemSchoolData.schoolCustomValues = [];
        }
        
        const existingIndex = this.flight.tandemSchoolData.schoolCustomValues.findIndex(cv => cv.key === key);
        
        if (existingIndex >= 0) {
            this.flight.tandemSchoolData.schoolCustomValues[existingIndex].value = value;
        } else {
            this.flight.tandemSchoolData.schoolCustomValues.push({ key, value });
        }

        // A value change can flip a disabled field's visibility - see the
        // filter in getActiveCustomFields().
        this.getActiveCustomFields();
    }

    private ensureBooleanFieldsInitialized(): void {
        // Ensure schoolCustomValues array exists
        if (this.flight?.tandemSchoolData && !this.flight.tandemSchoolData.schoolCustomValues) {
            this.flight.tandemSchoolData.schoolCustomValues = [];
        }
        
        // Initialize only REQUIRED boolean fields to false if not set
        const allFields = this.flight?.tandemSchoolData?.tandemSchool?.configuration?.tandemModule?.flightConfig?.customFields || [];
        allFields.forEach(field => {
            if (field.type === 'boolean' && field.required && !field.disabled) {
                const existingValue = this.getCustomFieldValue(field.key);
                if (existingValue === null || existingValue === undefined) {
                    this.customFieldValues[field.key] = false;
                    this.setCustomFieldValue(field.key, false);
                }
            }
        });
    }

    private initializeCustomValues(): void {
        if (this.flight?.tandemSchoolData?.schoolCustomValues) {
            const newValues: { [key: string]: any } = {};
            this.flight.tandemSchoolData.schoolCustomValues.forEach(cv => {
                newValues[cv.key] = cv.value;
            });
            this.customFieldValues = newValues;
        } else {
            this.customFieldValues = {};
        }
    }
}
