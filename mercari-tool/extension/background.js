/*
 * バックグラウンド：拡張機能のボタンを押したら、画面の右側（サイドパネル）を開くだけ。
 * メルカリの画面を勝手に操作することはしない（入力はサイドパネルのボタンを押したときだけ）。
 */
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}
