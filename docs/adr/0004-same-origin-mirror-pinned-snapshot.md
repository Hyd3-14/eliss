# TeX Live ミラーは同一 origin の Worker 経由で配信し、スナップショットは日付固定する

ミラーは Eliss と同一 origin の Worker 経由で R2 から配信する。同一 origin なら CORS の許可が不要で、無料枠超過時の配信停止フラグも同じ Worker に置ける。参照する TeX Live スナップショットは日付で固定し、`current` への追従はしない。追従すると原稿の再現性が Eliss の知らない所で変わるため、切り替えは版上げ作業として明示的に行う。
