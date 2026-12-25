# 検証記録

2026-12-25 / Kiro Crew 0.17.0 / Node 24 / Python 3.12。

- 単体テスト: 土日、JST日付境界、reopen、閉鎖期間外、0ポイント、未設定、期日超過、重複、repo間番号衝突。
- API境界: 無署名401、巨大body413、不正目標400、デモ書込403。
- cache: TTL内の再取得なし、部分失敗時の旧cache維持、snapshot非追加、目標のフィールド分離。
- GraphQL: cursor全ページ、cursor反復拒否、partial errors拒否。
- UI: TypeScript、ESM build、デモbuild、Playwrightでフィールド選択、バーン日別値、ロードマップ、欠落表示、狭幅、履歴タブ。
- 実データ: 専用Project #13、2repo、6issue、2milestoneをadapter経由で取得。
- 実データのIteration / Points / Checkpointの選択で集計を実行。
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
