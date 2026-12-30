export type GatePersonKind = "resident" | "employee" | "visitor";

export type GatePhoto = {
  id: string;
  url: string;
  capturedAt: string;
  expiresAt: string;
  visitId: string | null;
  linkedAt: string | null;
  uploadedBy: string | null;
  createdAt: string;
};

export type GateVisit = {
  id: string;
  personKind: GatePersonKind;
  personId: string | null;
  personName: string;
  nationalId: string;
  jobTitle: string;
  carNumber: string;
  carType: string;
  entryAt: string;
  exitAt: string | null;
  notes: string;
  createdAt: string;
  photos: GatePhoto[];
};

export type GateVisitorProfile = {
  id: string;
  name: string;
  nationalId: string;
  phone: string;
  jobTitle: string;
  carNumber: string;
  carType: string;
  notes: string;
  visitCount: number;
  lastVisitAt: string | null;
};

export type GatePersonOption = {
  kind: GatePersonKind;
  id: string;
  name: string;
  nationalId: string;
  jobTitle?: string;
  carNumber?: string;
  carType?: string;
  meta: string;
};

export type GateBundle = {
  visits: GateVisit[];
  visitors: GateVisitorProfile[];
  residents: GatePersonOption[];
  employees: GatePersonOption[];
  pendingPhotos: GatePhoto[];
  defaultPhotoRetentionDays: number;
};
