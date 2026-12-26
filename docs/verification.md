# 検証記録

2026-12-25 / Kiro Crew 0.17.0 / Node 24 / Python 3.12。

最終の手元検証: Python 30テスト成功（ホスト署名を含む）、Playwright 4テスト成功、両UI build成功。
独立確認後の修正: Iterationの適用先をバーンと4数値に限定して明記。
空のIterationでも全体の進捗・月次・ロードマップ・全Iteration比較を保持する回帰テストを追加。
events空のCLOSEDは現在stateで完了に計上し、過去値は不明、完了月は対象外、警告を表示。
独立再現2件を含むPython 30テストが成功。
CIではホストSDKがないため署名テスト1件を明示skipし、他のAPI境界テストは実行します。

専用Projectの最終読取: issue件数は総6・完了2・残4。
Points合計は総6・完了0・残6（完了issueは0ポイント）。
2repoで同じ#1/#2/#3があり、node IDで別issueとして集計。
再開イベントは計4件。Project側の状態連動で再閉鎖されたため、
フィールド設定後にテスト#2を再開しています。全て実際の時刻です。

- 単体テスト: 土日、JST日付境界、reopen、閉鎖期間外、0ポイント、未設定、期日超過、重複、repo間番号衝突。
- API境界: 無署名401、巨大body413、不正目標400、デモ書込403。
- cache: TTL内の再取得なし、部分失敗時の旧cache維持、snapshot非追加、目標のフィールド分離。
- GraphQL: cursor全ページ、cursor反復拒否、partial errors拒否。
- UI: TypeScript、ESM build、デモbuild、Playwrightでフィールド選択、バーン日別値、ロードマップ、欠落表示、狭幅、履歴タブ。
- 実データ: 専用Project #13、2repo、6issue、2milestoneをadapter経由で取得。
- 実データのIteration / Points / Checkpointの選択で集計を実行。
- 月次目標の量に応じた達成見込、達成済み、月内未達見込を単体テスト。
- 遅い手動再読取が新しいフィールド選択を上書きしないことをPlaywrightで確認。
- 履歴のclosed/reopenedはGitHubから全取得。テストのclosedAtは実際の時刻。
- ホストimportmapにReact、react-dom/client、JSX runtime、app-sdkがあることを確認。

## 導入確認の制限

`kirocrew app install /Users/taisuke/.kiro/crew/scratch/2ee0f65d/projects-app`
を実行。ホストの保護領域で失敗:

```
could not clear earlier browsing sites for 'gh-projects-insights':
[Errno 17] File exists: '/Users/taisuke/.kiro/crew/member-records/app-browser-sites'
```

`kirocrew app info gh-projects-insights` は未導入と回答。
保護や設定は変更していません。実ホストでのmount/proxy往復は未確認です。
ホスト外の通常端末でREADMEの導入コマンドを実行してください。
この制限はデモとGitHub adapterの検証とは分けて扱っています。

## 既知の制限

再構成された履歴は過去フィールド値の実測ではありません。
初回は全取得のため大きなProjectで遅くなります。差分同期はありません。
snapshotは要求時のみ。日次自動収集やsnapshotだけを使う別バーン線は未実装。
予測は28日固定、最低2完了issue。祝日は営業日に含みます。
milestoneはProjectに登場するものだけを全issue集計。
独立した人による使い勝手の確認は未実施です。
