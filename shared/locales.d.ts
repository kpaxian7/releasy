export interface StoreLocaleEntry {
  code: string;
  apple: string;
  google: string;
  labelZh: string;
  labelEn: string;
}

export declare const STORE_LOCALES: StoreLocaleEntry[];
export declare const PLAY_SUPPORTED_LANGS: Set<string>;
export declare function toAppleLocale(code: string): string;
export declare function fromAppleLocale(code: string): string;
export declare function toPlayLanguage(code: string): string;
export declare function fromPlayLanguage(code: string): string;
export declare function getLocaleDisplayName(code: string, uiLanguage?: string): string;
