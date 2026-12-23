export declare const APPLE_FIELD_LIMITS: {
  readonly appName: 30;
  readonly subtitle: 30;
  readonly promotionalText: 170;
  readonly keywords: 100;
  readonly description: 4000;
  readonly releaseNotes: 4000;
};

export declare const GOOGLE_FIELD_LIMITS: {
  readonly appName: 30;
  readonly subtitle: 80;
  readonly shortDescription: 80;
  readonly description: 4000;
  readonly releaseNotes: 500;
};

export declare function unicodeLength(value?: string | null): number;
export declare function sliceUnicode(value: string | null | undefined, max?: number): string;
