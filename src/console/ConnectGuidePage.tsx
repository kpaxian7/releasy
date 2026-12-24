import { ArrowLeft, ArrowRight, Check, ChevronDown, CircleHelp, ExternalLink, Info, Lock } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { StoreKind } from "../types";
import { dictionary, useI18n, type TranslationKey } from "../i18n";

/**
 * 「连接商店账号」独立引导页(从绑定页未连接卡片的「查看获取步骤」进入)。
 * 单列阅读:开始前须知 → 按所在网站分组的编号步骤 → 回到 Releasy → 按现象查的常见问题。
 * 流程、职能与权限名按 Apple / Google 官方文档核对,改文案时保持与商店界面用词一致。
 *
 * 截图约定:把图片放到 src/assets/guide/{shotId}.png(jpg/webp 亦可)即自动展示,缺图时不占位。
 */

const shotModules = import.meta.glob("../assets/guide/*.{png,jpg,jpeg,webp}", {
  eager: true,
  query: "?url",
  import: "default"
}) as Record<string, string>;

function shotUrl(id: string): string | null {
  for (const [path, url] of Object.entries(shotModules)) {
    const base = (path.split("/").pop() || "").replace(/\.(png|jpe?g|webp)$/i, "");
    if (base === id) return url;
  }
  return null;
}

interface GuideLink {
  url: string;
  label: TranslationKey;
}

interface GuideApiBlock {
  name: string;
  url: string;
  howKey: string;
  descKey: string;
}

interface GuideStep {
  /** i18n 段:guidePage.{store}.{key}.title(可选 .entry / .body / .note / .aside / .branchToggle + .branchTitle + .branchBody) */
  key: string;
  links?: GuideLink[];
  /** 先用文字指引页面内点击路径，右侧附「找不到入口？直达…」辅助外链 */
  hasEntry?: boolean;
  fallbackLink?: GuideLink;
  /** 分块列出需逐个启用的 API（名称 + 直达链接 + 开启方式 + 接口作用） */
  apiBlocks?: GuideApiBlock[];
  omitBody?: boolean;
  hasBranch?: boolean;
  hasNote?: boolean;
  /** 展示 Play Console 要勾选的权限清单 */
  permissions?: boolean;
  hasAside?: boolean;
  shotId?: string;
  shotCaption?: TranslationKey;
}

interface GuideSection {
  title: TranslationKey;
  steps: GuideStep[];
}

const ASC_KEYS_LINK: GuideLink = {
  url: "https://appstoreconnect.apple.com/access/integrations/api",
  label: "guidePage.linkAscKeys"
};

const SECTIONS: Record<StoreKind, GuideSection[]> = {
  apple: [
    {
      title: "guidePage.sectionAsc",
      steps: [
        {
          key: "s1",
          links: [ASC_KEYS_LINK],
          hasBranch: true,
          hasNote: true,
          shotId: "apple-01-generate-key",
          shotCaption: "guidePage.shot.apple1"
        },
        {
          key: "s2",
          hasNote: true,
          shotId: "apple-02-download-p8",
          shotCaption: "guidePage.shot.apple2"
        },
        {
          key: "s3",
          shotId: "apple-03-copy-ids",
          shotCaption: "guidePage.shot.apple3"
        }
      ]
    }
  ],
  google: [
    {
      title: "guidePage.sectionCloud",
      steps: [
        {
          key: "s1",
          links: [{ url: "https://console.cloud.google.com/projectcreate", label: "guidePage.linkCloudProject" }]
        },
        {
          key: "s2",
          hasEntry: true,
          fallbackLink: { url: "https://console.cloud.google.com/apis/library", label: "guidePage.linkApiLibrary" },
          omitBody: true,
          apiBlocks: [
            {
              name: "Google Play Developer Reporting API",
              url: "https://console.cloud.google.com/apis/library/playdeveloperreporting.googleapis.com",
              howKey: "s2.api1.how",
              descKey: "s2.api1.desc"
            },
            {
              name: "Google Play Android Developer API",
              url: "https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com",
              howKey: "s2.api2.how",
              descKey: "s2.api2.desc"
            }
          ],
          shotId: "google-01-enable-api",
          shotCaption: "guidePage.shot.google1"
        },
        {
          key: "s3",
          hasEntry: true,
          fallbackLink: {
            url: "https://console.cloud.google.com/iam-admin/serviceaccounts",
            label: "guidePage.linkCloudSa"
          },
          hasNote: true,
          shotId: "google-02-create-service-account",
          shotCaption: "guidePage.shot.google2"
        },
        {
          key: "s4",
          hasNote: true,
          shotId: "google-03-json-key",
          shotCaption: "guidePage.shot.google3"
        }
      ]
    },
    {
      title: "guidePage.sectionPlay",
      steps: [
        {
          key: "s5",
          hasEntry: true,
          fallbackLink: { url: "https://play.google.com/console/users-and-permissions", label: "guidePage.linkPlayUsers" },
          permissions: true,
          hasAside: true,
          hasNote: true,
          shotId: "google-04-invite-user",
          shotCaption: "guidePage.shot.google4"
        }
      ]
    }
  ]
};

const PERMISSIONS: TranslationKey[] = [
  "guidePage.google.perm1",
  "guidePage.google.perm2",
  "guidePage.google.perm3",
  "guidePage.google.perm4"
];

const FAQ_KEYS: Record<StoreKind, string[]> = {
  apple: ["faq1", "faq2", "faq3", "faq4", "faq5", "faq6"],
  google: ["faq1", "faq2", "faq3", "faq4", "faq5", "faq6", "faq7", "faq8"]
};

/** 高亮界面上要点的名称(「」或 “” 内)和文件名等字面值(反引号内) */
function renderInline(text: string): ReactNode[] {
  return text.split(/(「[^」]+」|“[^”]+”|`[^`]+`)/).map((part, index) => {
    if (/^[「“]/.test(part)) {
      return (
        <span className="uc-cg-ui" key={index}>
          {part.slice(1, -1)}
        </span>
      );
    }
    if (part.startsWith("`")) {
      return (
        <span className="uc-cg-literal" key={index}>
          {part.slice(1, -1)}
        </span>
      );
    }
    return part;
  });
}

function GuideLines({ text }: { text: string }) {
  return (
    <ul className="uc-cg-lines">
      {text.split("\n").map((line) => (
        <li key={line}>{renderInline(line)}</li>
      ))}
    </ul>
  );
}

function GuideNote({ text }: { text: string }) {
  return (
    <p className="uc-cg-note">
      <Info size={15} aria-hidden="true" />
      <span>{renderInline(text)}</span>
    </p>
  );
}

function GuideShot({ id, caption }: { id: string; caption: string }) {
  const url = shotUrl(id);
  if (!url) return null;
  return (
    <figure className="uc-cg-shot">
      <img src={url} alt={caption} />
      <figcaption>{renderInline(caption)}</figcaption>
    </figure>
  );
}

interface ConnectGuidePageProps {
  store: StoreKind;
  onSwitchStore: (store: StoreKind) => void;
  onBack: () => void;
}

export function ConnectGuidePage(props: ConnectGuidePageProps) {
  const { language, t } = useI18n();
  const store = props.store;
  const prefix = `guidePage.${store}`;
  const copy = (key: string) => t(`${prefix}.${key}` as TranslationKey);
  const [openBranches, setOpenBranches] = useState<Record<string, boolean>>({});

  const toggleBranch = (branchKey: string) => {
    setOpenBranches((prev) => ({ ...prev, [branchKey]: !prev[branchKey] }));
  };

  // 步骤号跨分组连续;最后一步固定是回到 Releasy
  let stepNumber = 0;

  return (
    <div className="uc-page uc-cg-page">
      <header className="uc-cg-head">
        <button type="button" className="uc-ghost-button" onClick={props.onBack}>
          <ArrowLeft size={14} />
          {t("guidePage.back")}
        </button>
        <div className="uc-cg-tabs" role="tablist" aria-label={t("guidePage.title")}>
          {(["apple", "google"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={store === kind}
              className={`uc-cg-tab${store === kind ? " is-active" : ""}`}
              onClick={() => props.onSwitchStore(kind)}
            >
              {kind === "apple" ? "App Store Connect" : "Google Play Console"}
            </button>
          ))}
        </div>
      </header>

      <div className="uc-cg-intro">
        <h1>{copy("title")}</h1>
        <p>{copy("intro")}</p>
      </div>

      <dl className="uc-cg-facts">
        <div>
          <dt>{t("guidePage.factWho")}</dt>
          <dd>{renderInline(copy("who"))}</dd>
        </div>
        <div>
          <dt>{t("guidePage.factTime")}</dt>
          <dd>{copy("time")}</dd>
        </div>
        <div>
          <dt>{t("guidePage.factResult")}</dt>
          <dd>{copy("result")}</dd>
        </div>
      </dl>

      {SECTIONS[store].map((section) => (
        <section className="uc-cg-section" key={section.title}>
          <h2>{t(section.title)}</h2>
          <ol className="uc-cg-steps">
            {section.steps.map((step) => {
              stepNumber += 1;
              return (
                <li className="uc-cg-step" key={step.key}>
                  <span className="uc-cg-num">{stepNumber}</span>
                  <div className="uc-cg-body">
                    <h3>{copy(`${step.key}.title`)}</h3>
                    {step.links || step.hasBranch ? (
                      <div className="uc-cg-links">
                        {(step.links || []).map((link) => (
                          <a
                            className="uc-ghost-button uc-cg-link"
                            key={link.url}
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            title={link.url}
                          >
                            {t(link.label)}
                            <ExternalLink size={13} />
                          </a>
                        ))}
                        {step.hasBranch ? (
                          <button
                            type="button"
                            className={`uc-cg-branch-toggle${openBranches[`${store}:${step.key}`] ? " is-open" : ""}`}
                            aria-expanded={Boolean(openBranches[`${store}:${step.key}`])}
                            onClick={() => toggleBranch(`${store}:${step.key}`)}
                          >
                            <CircleHelp size={13} aria-hidden="true" />
                            <span>{renderInline(copy(`${step.key}.branchToggle`))}</span>
                            <ChevronDown size={13} aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {step.hasBranch && openBranches[`${store}:${step.key}`] ? (
                      <div className="uc-cg-branch">
                        <strong className="uc-cg-branch-title">
                          {renderInline(copy(`${step.key}.branchTitle`))}
                        </strong>
                        <GuideLines text={copy(`${step.key}.branchBody`)} />
                      </div>
                    ) : null}
                    {step.hasEntry ? (
                      <p className="uc-cg-entry">
                        <span>{renderInline(copy(`${step.key}.entry`))}</span>
                        {step.fallbackLink ? (
                          <a
                            className="uc-cg-fallback-link"
                            href={step.fallbackLink.url}
                            target="_blank"
                            rel="noreferrer"
                            title={step.fallbackLink.url}
                          >
                            {renderInline(t(step.fallbackLink.label))}
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        ) : null}
                      </p>
                    ) : null}
                    {step.apiBlocks ? (
                      <div className="uc-cg-api-list">
                        {step.apiBlocks.map((api) => (
                          <div className="uc-cg-api-card" key={api.url}>
                            <div className="uc-cg-api-head">
                              <code className="uc-cg-api-name">{api.name}</code>
                              <a
                                className="uc-ghost-button uc-cg-link uc-cg-api-link"
                                href={api.url}
                                target="_blank"
                                rel="noreferrer"
                                title={api.url}
                              >
                                {t("guidePage.linkApiDirect")}
                                <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            </div>
                            <dl className="uc-cg-api-meta">
                              <div>
                                <dt>{t("guidePage.apiLabelHow")}</dt>
                                <dd>{renderInline(copy(api.howKey))}</dd>
                              </div>
                              <div>
                                <dt>{t("guidePage.apiLabelRole")}</dt>
                                <dd>{renderInline(copy(api.descKey))}</dd>
                              </div>
                            </dl>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {!step.omitBody ? <GuideLines text={copy(`${step.key}.body`)} /> : null}
                    {step.permissions ? (
                      <ul className="uc-cg-perms">
                        {PERMISSIONS.map((key) => (
                          <li key={key}>
                            <Check size={14} aria-hidden="true" />
                            <span>
                              {t(key)}
                              {/* Play Console 的界面语言可能和 Releasy 不同,中文界面同时给英文原名方便对照 */}
                              {language === "zh-CN" ? (
                                <span className="uc-cg-perm-alt">{dictionary[key].en}</span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {step.hasAside ? (
                      <p className="uc-cg-aside">{renderInline(copy(`${step.key}.aside`))}</p>
                    ) : null}
                    {step.hasNote ? <GuideNote text={copy(`${step.key}.note`)} /> : null}
                    {step.shotId ? <GuideShot id={step.shotId} caption={t(step.shotCaption!)} /> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}

      <section className="uc-cg-section">
        <h2>{t("guidePage.sectionReleasy")}</h2>
        <ol className="uc-cg-steps">
          <li className="uc-cg-step">
            <span className="uc-cg-num">{stepNumber + 1}</span>
            <div className="uc-cg-body">
              <h3>{copy("done.title")}</h3>
              <GuideLines text={copy("done.body")} />
              <button type="button" className="uc-primary-button uc-cg-cta" onClick={props.onBack}>
                {t("guidePage.ready")}
                <ArrowRight size={15} />
              </button>
              <p className="uc-cg-secure">
                <Lock size={13} aria-hidden="true" />
                <span>{t("guidePage.secureNote")}</span>
              </p>
            </div>
          </li>
        </ol>
      </section>

      <section className="uc-cg-section" key={store}>
        <h2>{t("guidePage.faqTitle")}</h2>
        <div className="uc-cg-faq">
          {FAQ_KEYS[store].map((key) => (
            <details className="uc-cg-faq-item" key={key}>
              <summary>
                <span>{renderInline(copy(`${key}.q`))}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <GuideLines text={copy(`${key}.a`)} />
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
