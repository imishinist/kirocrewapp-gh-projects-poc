# UI・実テスト・選択更新の修正

2026-12-28。対象はPR #4の手元作業木。公開・host更新は行わない。

## 原因と修正

| 症状 | 原因 | 修正 |
|---|---|---|
| 本体と文字・色が違う | `system-ui`を固定し、本体にない`--bg-primary`等を参照 | 本体の`--font-body`、`--bg`、`--text`、`--card`、`--border`等を継承 |
| 保存済projectの単位変更が効かない | report要求で保存済iteration/epic/milestoneだけを採用。選択したnumericを落としていた | 保存値へ画面の選択を上書きし、numericも要求へ渡す |
| epic変更で全グラフが消える | effect冒頭の`setPacket(null)`で画面全体がunmount | 前のpacketと各projectのpacketを保持。必要なパネルだけ`aria-busy` |
| 保存失敗が分からない | 画面の選択と保存結果を区別しにくい | project別の未保存エラーと「選択を再保存」。画面内の選択は保持 |
| 同じ形の理由が不明 | 範囲・件数・単位が不明 | 各パネルに範囲と件数・単位、同値なら同値の説明 |
| テストデータへの入口がない | 架空デモだけが組込み | receiptを参照する読取専用の「実テスト • Project13」を追加 |

最新要求だけが画面を更新する。遅延した古い返答は採用しない。
選択保存は、従来どおりproject単位で直列にする。
設定保存が失敗した場合、未保存設定をreport用の正しい設定として残さない。

## 本体の参照元

`/Applications/KiroCrew.app/Contents/Resources/app.asar`の目録を読取。
ここはElectron側の資産で、ページのCSSは含まなかった。
実際にインストールされているページ資産は、次の配下にある。

`/Applications/KiroCrew.app/Contents/Resources/backend-dist/kirocrew-backend/lib/python3.12/site-packages/kiro_crew/static/dist/`

- `vendor/kirocrew-app-sdk.d.ts`：公式`useAppApi`とAppHost内providerの契約。既存のproviderとAPI prefixを維持した。SDKに汎用フォーム部品の公開exportはないため、未公開の本体JS部品はimportしない。
- `assets/first-load-shared-BATq6wAH.css`：実際のbody字体、light/dark palette、radius、フォームの字体継承。
- `assets/first-load-shared-PZm6Sj7V.js`：共通見出し・buttonの実際のclass。見出し`text-base font-semibold`、button`text-[13px]`、角丸6px・枠線・余白。
- `assets/tabsPill-DewiM9B2.js`：12px/500、背景`bg-bg-elevated`、選択色`text-accent`、角丸8px/6px。

CSS SHA-256: `39d3697dd55482c9d0fabe861c5d45999c8333f44254cb01d082f7c24c298ede`。
共通JS SHA-256: `b00e0f400cd6852da68adb76d5dcc80457d6d12784ae70674fdab0b7415ea3a4`。
tabsPill SHA-256: `a27b665390ad83213a7af9533433becea4d3d5050e7d8eaadbf739d7a6e6842f`。

| 箇所 | 本体に合わせる値 |
|---|---|
| 本文 | `--font-body`、14px、400、1.55 |
| 見出し | 16px、600、`--text-strong` |
| フォーム | 同じ字体、14px、500 |
| ラベル | 13px、500 |
| タブ | 12px、500 |
| 背景・枠 | `--bg`、`--card`、`--border` |
| 操作色・focus | `--accent`、2px outline |
| 角丸 | `--radius-sm/md/lg` |

lightの本文は`#3f3f46`、背景は`#fafafa`。
darkの本文は`#e4e4e7`、背景は`#12141a`。
インストール済CSSをそのまま読み、computed styleで本体bodyとの字体一致を確認する。
themeの色・字体変更はCSS変数を通して引き継ぐ。
独自の字体、別のテーマ、steeringによる再デザインは加えない。

## 実テストの開き方

1. 更新したCrew版の「Projects分析」を開く。
2. 「プロジェクト」から「実テスト • Project13」を選ぶ。
3. 「集計単位」をissue件数またはPointsへ変える。
4. 各パネルのIteration、epic、マイルストーンを変える。
5. 「再読取」でGitHubを再同期する。

入口は`fixtures/test-resources.json`を読む。
既存projectを作り直さず、既存設定へのPOSTもしない。
組込みidは`test-resources`。POSTによる上書きは拒否する。
組込みの選択は画面内で保持し、通常の保存済projectの選択は従来どおり保存する。

参照先は[Project13](https://github.com/users/imishinist/projects/13)。
Project全体ではreceiptにある2repoを含む。
リリースは既定では`imishinist/kirocrewapp-gh-projects-poc`のmilestoneに限定する。
各パネルにもそのrepoを表示する。
別repoのリリースは通常のproject設定で選べる。

署名付きApp API経路とGitHub読取権限が必要。
公開`--demo`サーバーには、この入口も実データも渡さない。
公開デモは「架空データ」と明記し、Crew版の実テスト入口を案内する。
privateのテストrepoを、公開デモから見られるようにはしない。

## live GitHub読取の証拠

2026-12-28に`gh project view/field-list/item-list`、2repoの`gh api`、6issueの`gh issue list --state all`を読取。
続いて本番adapterの`resolve`、`fetch_project`、`fetch_repository_milestones`で再読取した。
16fields、6issues、2repoを確認。issue・field・milestoneへの書込はない。

| 対象 | 内容 |
|---|---|
| Project | Kiro Projects App Test 2026-12-25 |
| repo 1 | imishinist/kirocrewapp-gh-projects-poc |
| repo 2 | imishinist/kirocrewapp-gh-projects-test-data |
| 各repo #1 | CLOSED / Done / Points 0 |
| 各repo #2 | OPEN / Done / Points 1 |
| 各repo #3 | OPEN / Todo / Points 2 |
| Sprint 1 | 2026-12-21開始、14日 |
| Sprint 2 | 2027-01-04開始、14日 |

StatusのDoneとissueのCLOSEDは同じとは限らない。
完了判定は既存どおりstateと完了・再開履歴を使う。
Statusは累積フローに使う。片方へ勝手に合わせない。

12/28時点のSprint 1の値。各セルは件数 / Points。

| 範囲 | 追加 | 消化 | 残量 |
|---|---:|---:|---:|
| バリデーション | 2 / 0 | 2 / 0 | 0 / 0 |
| 新規登録 | 2 / 2 | 0 / 0 | 2 / 2 |
| 更新 | 2 / 4 | 0 / 0 | 2 / 4 |
| 既定リリース | 3 / 3 | 1 / 0 | 2 / 3 |

新規登録と更新は、件数では同じ形になる。
Pointsでは2と4に変わる。表示が同じことだけでは不具合と決めない。
全体も総量はどちらも6だが、残量は4件と6 Pointsに分かれる。
Sprint 2はissueなし。全Iteration比較とepic・リリースの値は残す。
未来期間・観測していない計画は、0にせず不明のまま。

## 選択の適用範囲

| 操作 | 要求 | 更新表示 |
|---|---|---|
| Project | id・そのprojectの選択 | そのProject |
| Iteration | selection.iteration | 通常バーン |
| epic | selection.epic | epicバーン |
| milestone | selection.milestone | リリース |
| 単位 | selection.numeric | 全パネル |
| 再読取 | refresh=1 | 全パネル |

再読取以外の選択変更は、通常の5分cacheを利用する。
再読取の後も、以降の選択が毎回強制同期になることはない。
更新中もグラフを取り外さず、「前の値を表示」と示す。
数値に添える範囲と単位は、表示中の返答に合わせる。

## 検証と区別

最終結果：通常Pythonは64件中63成功・SDK未接続の1件skip。
インストール済SDKのPythonで、その署名照合1件も別途成功。
既存ChromeのPlaywrightは、live読取を含む全21件が成功。
production ESM、公開previewの両buildも成功。previewには既存のbundle size警告がある。

- Python API試験：署名入口、公開デモの分離、receipt入口の設定保持、Number変更、cacheと強制同期、既存DB再起動・migration。
- Chrome + production ESM：`dist/index.mjs`をViteで変換せずimport。ブラウザー内に`process`はなく、API provider/prefixを維持する。
- 隔離fixture試験：実backendの架空デモ計算へ選択値を渡す。要求値、返答の表、各パネルのbusy、全chart DOM、開いた表、scroll差3px未満、document要求1回を確認。
- 遅延試験：900msと50msの逆順返答、保存503、再保存、A→B→A、reload後の保存値を確認。別Projectに保存エラーを混ぜない。
- live読取＋隔離描画：上記adapterが取得した実GitHubデータを、そのまま`charts`へ渡す。通信とSDK providerだけを試験用に差し替える。過去の観測を作らず、取得時点の1観測だけを使う。
- 本体CSSをそのまま読み、light/darkのcomputed字体・太さ・色をassert。1440×1800の画像を読んで確認。390px幅の横はみ出しも確認。

再実行は`ui`ディレクトリで行う。実読取と本体CSSの試験だけ明示opt-in。

```sh
npm run build
CHROME_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
GPI_LIVE_READ=1 \
GPI_HOST_ASSETS='/Applications/KiroCrew.app/Contents/Resources/backend-dist/kirocrew-backend/lib/python3.12/site-packages/kiro_crew/static/dist/assets' \
npx playwright test e2e/ui-data-feedback.spec.ts
```

本体資産のfilenameはインストール版に対応する。
版が変わった場合、出典とopt-in試験のfilenameを再確認する。
通常の試験にはGitHub接続も本体CSSも不要。

画像はsession scratchの`ui-data-feedback-light.png`と`ui-data-feedback-dark.png`。
各試験の添付JSONに、要求、実issueのstate/field、computed styleを残す。
privateデータのsnapshotをリポジトリへ追加しない。

## 限界

本体AppHost内の実mount・正式更新は親の確認範囲。
隔離SDK providerでの成功を、本体mount成功とは扱わない。
本体dashboard browserの拒否は回避しない。認証API、設定、保護も変更しない。
本体内の操作動画は未取得。静止画を部分更新の証拠には使わず、操作試験のDOM・要求・表のassertで区別した。
spec.md、DB schema、保存済project、目標、過去観測の意味は変えない。
手元commitまで。publish、push、新issue、追加レビューは行わない。

## 独立確認後の追補：未取得Projectへの初回切替

3a153c0では、切替先のpacketがまだcacheにない場合に`packet`がundefinedとなり、
`r&&`分岐が全chartをunmountしていた。同一Project内の選択変更だけでは拾えなかった。
追加した限定回帰も、修正前のproduction ESMで両方失敗した。chart数は5から0になった。

初回切替でも最後に表示したpacketを保持する。
「読取先: Project B / 表示中: Project A（前の値）」を明示する。
その間の範囲・単位・選択欄は表示元のProject Aにそろえ、操作を無効にする。
Project選択は有効なままなので、応答を待たず元へ戻れる。
返答後だけProject Bの値へ置き換え、返答前に戻った場合は遅れたBを採用しない。
状態行は常に同じ高さを使い、文言変更でscrollを動かさない。

限定回帰は2経路：Bの返答後にAへ戻る場合、Bの返答前にAへ戻る場合。
両方とも、未変換production ESMと既存Chromeで、5chartの同一DOM、開いた表、
scroll差0px、document要求1回、表示元と単位、遅延返答の排除を検査する。
backend・実テスト入口・本体配色/字体・選択保存は変更しない。
全suiteは再実行しない。公開・push・updateは独立再確認まで保留する。
修正後の限定2件はともに成功。両経路で5chartのDOM保持・表のopen・scroll差0pxを確認。
production buildと型確認も成功。元Projectの再返答完了まで待って試験を閉じた。

## 本人更新後の引継ぎと実Appの502

2026-12-28 16:14 UTCの本人push/updateについて、親からexit 0・独立確認受理の報告。
親の公開ESM照合値は`394b111a611a14c8957b84c6e27cd0069e64ff8d0db5ee253032c57cd73b1ec0`。
このhashの公開bytesは本workerから再取得していない。
公式CLI `kirocrew app info gh-projects-insights`で、enabled=trueと
updatedAt=`2026-12-28T16:14:28Z`を直読した。これはbackend内の読取成功を意味しない。

旧head `f340e6f6f27393577a018898047545e371e7d6a0`のCIは、両runを直読して成功を確認。

- [push CI 52334425255](https://github.com/imishinist/kirocrewapp-gh-projects-poc/actions/runs/52334425255)：completed / success、head一致。
- [pull_request CI 52334434441](https://github.com/imishinist/kirocrewapp-gh-projects-poc/actions/runs/52334434441)：completed / success、head一致。

ただし本人の実Appから、次の502が報告されたため、itemは完了扱いにしない。

```text
読取に失敗しました。AppApiError: API 502: {"error":"ghを実行できません。認証と接続を確認してください。"}
```

### 分かったこと・分からないこと

- 旧`backend/github.py`は、bare `gh`をsubprocessで起動していた。
- `OSError`と`TimeoutExpired`の両方を、同じ文言に変えていた。
- したがってこの文言だけでは、起動先不在・実行拒否・90秒timeout・認証のどれかを断定できない。
- App専用の`/Users/taisuke/.kiro/crew/apps/gh-projects-insights/data/logs/backend.log`は0 bytes。元のerrnoや実AppのPATHは記録されていなかった。
- 公式起動コード`apps/backend.py`は`minimal_env()`でPATH等の場所情報を維持し、standard sandbox内でbackendを起動する。
- `apps/registry_pipeline/subprocess_env.py`の`minimal_env`もPATHをそのまま渡す。シェルの設定ファイルを読む契約ではない。
- 同じ公式起動コードのNode解決には、macOS Dock起動のPATHがHomebrewを含まない例が明記されている。今回の実Appにも当たるかは未測定。
- shellの`gh`は`/opt/homebrew/bin/gh`。実体はregular executable、mode 0555。この事実を、実Appからの実行成功には使わない。
- workerには稼働中backend内のPATH/errnoを返す公式診断口がなく、実App環境の最小応答は未確認。

### 今回の最小修正

通常のPATH hitを先に使い、環境を書き換えない。
実Appでは公式public backend SDKの`vetted_executable`でその実行先を検査する。
PATHが空振りした場合だけ、同SDKの`provider_executable_candidates('gh')`を検査して最初の受理先を使う。
アプリ独自のHomebrew絶対パス、ログインshell、shell=True、内部のhost gh runnerは使わない。
PATH hitの拒否後に別候補へ逃げない。実Appで検査SDKがない場合も未検査の実行へ戻さない。
SDKのないstandalone開発時だけ、従来の絶対PATH hitを維持する。候補場所は推測しない。
子は既存のApp backendのsandboxを引き継ぎ、権限・認証・環境変数の追加は行わない。

公開SDKの出典：インストール済パッケージの`apps/backend_sdk/tools.py`。
`vetted_executable`はseam 46、`provider_executable_candidates`はseam 52。
同ファイルは、どちらもcallerの可視範囲で検査するだけで、実行も権限追加もしないと定義している。
このhostのSDK_LEVELは104。

| code | 意味 |
|---|---|
| gh_resolver_unavailable | 安全な解決SDKなし |
| gh_not_found | 利用可能候補なし |
| gh_executable_refused | 本体検査で拒否 |
| gh_resolver_failed | 実行先検査失敗 |
| gh_spawn_failed | 起動OSError |
| gh_timeout | 90秒timeout |
| gh_exit_nonzero | 起動後の非zero |
| gh_invalid_response | UTF-8/JSON不正 |

APIは502を維持し、errorに加えて固定codeを返す。
起動OSErrorは例外型・errno、非zeroは終了コードを表示する。
ログも固定code・例外型・errno・候補の有無だけに絞る。
argv、stdout、stderr、全環境、例外の生文言はログ/APIへ出さない。

### 実測と限定回帰

本体同梱Pythonからpublic SDKを実行したが、これはworkerプロセスであり実Appではない。
通常PATHのghも、制御したGUI相当PATHの候補も、このworkerではSDK検査がNoneを返した。
存在する実行可能ファイルでも、検査拒否を「未インストール」や「認証不良」と扱わない。
拒否された実行先は起動せず、設定・環境の検査条件も緩めなかった。
したがってこのprobeでGitHubの最小応答を取得したという主張はしない。

`tests.test_gh_execution`、`tests.test_github`、`tests.test_api`の限定21件が成功。
通常PATH優先、SDK候補の受理/拒否、旧SDKでの拒否、環境保持、起動不可/timeout/非zeroの分離、
UTF-8/JSON、秘密を含む模擬出力の非表示、502のcode、既存のAPI・ページングを確認した。
全suite、build、UI全確認は再実行していない。DB・製品設定・manifest・本体styleも変更していない。

次の確認は、本人端末の既存update経路で新commitを入れた後の実App読取。
新しいcode/errno、または読取専用の最小応答を実Appから確認するまで、原因確定・修正完了とはしない。
本体内mount/APIの成功は引き続き未確認。workerからpush/update/publishはしない。
