import { STORE_LOCALES } from "../shared/locales.js";
import type {
  AppReviewDetailDraft,
  DeployState,
  ManualChecklistKey,
  ManualChecklistState,
  MetadataLocale,
  MetadataState,
  StoreKind
} from "./types";

export const languages = STORE_LOCALES.map((item) => ({
  code: item.code,
  label: item.labelZh,
  labelEn: item.labelEn
}));

// 空语言包:远端拉取前/失败时字段保持空(显示占位),绝不把演示文案当成线上数据展示
export const defaultLocale: MetadataLocale = {
  appName: "",
  subtitle: "",
  promotionalText: "",
  description: "",
  keywords: "",
  releaseNotes: "",
  websiteUrl: "",
  supportUrl: "",
  privacyUrl: "",
  privacyChoicesUrl: ""
};

export const defaultMetadata: MetadataState = {
  selectedAppId: "",
  defaultLocale: "zh-CN",
  category: "",
  websiteUrl: "",
  promotionalText: "",
  privacyUrl: "",
  privacyChoicesUrl: "",
  contentRightsDeclaration: "",
  supportUrl: "",
  copyright: "",
  primaryCategoryId: "",
  secondaryCategoryId: "",
  releaseType: "",
  phasedReleaseEnabled: false,
  phasedReleaseState: "",
  googleDefaultLanguage: "",
  contactEmail: "",
  contactPhone: "",
  contactWebsite: "",
  primary: defaultLocale,
  translations: {},
  targetLanguages: ["en", "ja", "ko"],
  availableLanguages: ["zh-CN"]
};

export const APPLE_CATEGORIES: { id: string; label: string }[] = [
  { id: "BOOKS", label: "Books" },
  { id: "BUSINESS", label: "Business" },
  { id: "CATALOGS", label: "Catalogs" },
  { id: "DEVELOPER_TOOLS", label: "Developer Tools" },
  { id: "EDUCATION", label: "Education" },
  { id: "ENTERTAINMENT", label: "Entertainment" },
  { id: "FINANCE", label: "Finance" },
  { id: "FOOD_AND_DRINK", label: "Food & Drink" },
  { id: "GAMES", label: "Games" },
  { id: "GRAPHICS_AND_DESIGN", label: "Graphics & Design" },
  { id: "HEALTH_AND_FITNESS", label: "Health & Fitness" },
  { id: "LIFESTYLE", label: "Lifestyle" },
  { id: "MAGAZINES_AND_NEWSPAPERS", label: "Magazines & Newspapers" },
  { id: "MEDICAL", label: "Medical" },
  { id: "MUSIC", label: "Music" },
  { id: "NAVIGATION", label: "Navigation" },
  { id: "NEWS", label: "News" },
  { id: "PHOTO_AND_VIDEO", label: "Photo & Video" },
  { id: "PRODUCTIVITY", label: "Productivity" },
  { id: "REFERENCE", label: "Reference" },
  { id: "SHOPPING", label: "Shopping" },
  { id: "SOCIAL_NETWORKING", label: "Social Networking" },
  { id: "SPORTS", label: "Sports" },
  { id: "STICKERS", label: "Stickers" },
  { id: "TRAVEL", label: "Travel" },
  { id: "UTILITIES", label: "Utilities" },
  { id: "WEATHER", label: "Weather" }
];

export const defaultReviewDetail: AppReviewDetailDraft = {
  contactFirstName: "",
  contactLastName: "",
  contactPhone: "",
  contactEmail: "",
  demoAccountRequired: false,
  demoAccountName: "",
  demoAccountPassword: "",
  notes: ""
};

export const MANUAL_CHECKLIST_ITEMS: {
  id: ManualChecklistKey;
  translationKey: string;
  link?: string;
}[] = [
  {
    id: "appPrivacy",
    translationKey: "deploy.checklist.appPrivacy",
    link: "https://appstoreconnect.apple.com/apps"
  },
  {
    id: "dsa",
    translationKey: "deploy.checklist.dsa",
    link: "https://appstoreconnect.apple.com/apps"
  },
  {
    id: "icp",
    translationKey: "deploy.checklist.icp",
    link: "https://appstoreconnect.apple.com/apps"
  },
  {
    id: "tax",
    translationKey: "deploy.checklist.tax",
    link: "https://appstoreconnect.apple.com/agreements"
  },
  {
    id: "medicalDevice",
    translationKey: "deploy.checklist.medicalDevice",
    link: "https://appstoreconnect.apple.com/apps"
  }
];

export const defaultManualChecklist: ManualChecklistState = MANUAL_CHECKLIST_ITEMS.reduce(
  (acc, item) => {
    acc[item.id] = false;
    return acc;
  },
  {} as ManualChecklistState
);

export const defaultDeploy: DeployState = {
  artifactPath: "",
  track: "production",
  rollout: 100,
  versionString: "",
  copyright: "",
  releaseType: "MANUAL",
  usesIdfa: false,
  appleBuilds: [],
  encryptionAlgorithm: "exempt",
  usesNonExemptEncryption: false,
  appEncryptionDeclarationId: "",
  reviewDetail: { ...defaultReviewDetail },
  manualChecklist: { ...defaultManualChecklist },
  status: "idle",
  logs: []
};

export const storeLabels: Record<StoreKind, string> = {
  google: "Google Play",
  apple: "App Store"
};
