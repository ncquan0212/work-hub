# work-hub: giao diện

Hướng dẫn cho agent (hoặc owner) viết hay sửa phần hiển thị của một module. Hệ màu, chữ và bố cục nằm ở
`src/core/style.ts`; khung trang ở `src/core/layout.ts`; các hàm dựng HTML dùng chung ở `src/core/html.ts`.
Thiết kế theo skill [hallmark](https://github.com/nutlope/hallmark), kiểu "app screen". Từ 01/12/2026 hệ là theme **Console** (làm lại
toàn bộ, decisions.md D35): xám than ba bậc ở chế độ tối, giấy ở chế độ sáng, hổ phách cho người, xanh lạnh cho số đo. Hệ được khoá ở
[`design.md`](../design.md) ở gốc repo (mọi trang đọc nó trước); file này là cách dùng nó trong code. Trước đó là Ultraviolet (09/11) và đợt
làm lại bố cục 01/12 ([Astryx](https://github.com/meta/astryx) chỉ để tham chiếu mẫu bố cục, D34: không dùng component, font hay CSS của nó).
Bảng token ở cuối file.

## Nguyên tắc

- **Không có script, trừ ba file.** CSP chỉ cho script của chính hub (`script-src 'self'`, không inline;
  `connect-src 'self'` cho `fetch`): `src/modules/develop/paste.js` (dán và kéo thả ảnh), `src/modules/develop/chat.js`
  (trang task như chat: Enter gửi, gửi không tải lại, tin mới tự hiện) và `src/modules/notify/push.js` (đăng ký thông báo
  đẩy), owner 09/11. Trang phải chạy đủ khi không có chúng
  (form vẫn gửi, trang tải lại), và mọi trạng thái khác vẫn là CSS (`details/summary`, `:hover`, `:focus-visible`,
  `aria-current`). Thêm script khác cần owner đồng ý. Script chỉ đưa vào trang HTML do hub dựng và đã escape, hoặc chữ đặt
  bằng `textContent`.
  Trang tự tải lại mỗi 60 giây, trừ trang có form hay số chỉ đổi mỗi ngày (`noRefresh`). Trang có nhiều mục gập tải lại
  mỗi 5 phút (`Res.every`; Hôm nay, nhóm Vận hành, Theo dõi và Report; tin gấp tới bằng thông báo đẩy, không nhờ trang tươi), vì một lần tải lại đóng mọi `<details>` đang mở. Đồng hồ ghi
  đúng điều đó ("Tự làm mới mỗi 5 phút", "Cập nhật trực tiếp", "Không tự làm mới"). Vì trang nhóm tự tải lại,
  panel không chứa ô nhập chữ: đặt form ở trang riêng rồi để link tới (gõ dở sẽ mất).
- **Màu và chữ chỉ qua token** ở `:root` trong `style.ts`. Không viết mã màu hay `font-family` trực tiếp. Nền đặc mang chữ trắng dùng
  `--accent-fill` / `--bad-fill` (không phải `--accent` / `--bad`, vốn là màu chữ: ở chế độ tối chúng sáng hơn và chữ trắng trên đó
  chỉ ~3:1); viền ô nhập và nút viền dùng `--control` (≥3:1 với nền). `test/ui.test.ts` tính tương phản các cặp này ở cả hai
  chế độ và đỏ khi một cặp tụt dưới 4,5:1 (chữ) hay 3:1 (viền).
- **Hai chế độ màu** theo cài đặt máy: sáng (giấy, colourway `paper` của Console) và tối (xám than, `graphite`). Token tự đổi, module không cần làm gì.
- **Hai màu có nghĩa, không phải trang trí.** **Hổ phách (`--accent`) là người**: việc đang chờ owner, nút chính duy nhất của một màn, chỗ đang
  đứng (tab hiện hành), tin của owner trong hội thoại, số đếm trên tab. **Xanh lạnh (`--cool`) là số đo**: một chỉ số, một đường biểu đồ, một
  phiên bản; không bao giờ là nút. Xanh lá và đỏ (`--good`, `--bad`) chỉ để báo trạng thái và chênh lệch, luôn đi kèm chữ hoặc ký hiệu (▲▼, "Gấp", "lỗi"),
  không bao giờ chỉ có màu. Một độ lệch chưa phải lỗi là hổ phách (`--warn` trỏ cùng màu). Ba mặt nền: `--paper` (trang), `--paper-2` (panel),
  `--paper-3` (sâu nhất: ô nhập, code, log, dòng đổi). Không bóng, không gradient, không làm mờ kính.
- **Hai phông, tự lưu trong repo** (`src/core/fonts`, giấy phép OFL ngay bên cạnh; server phục vụ ở `/fonts/…`, CSP có `font-src 'self'` và không nguồn nào khác):
  **Hanken Grotesk** cho mọi thứ đọc (tiêu đề 500, chữ 400, nhãn và nút 500, `strong` 600 là tối đa), **Reddit Mono** chỉ cho thứ máy ghi ra: id (`#43`, `FAP-148`),
  phiên bản, giờ, đường dẫn, code (`.measured`, `.tag`, `code`, `pre`). Chữ số của Hanken rộng đều nhau nên số thẳng cột không cần phông đơn cách, và dấu phẩy thập
  phân kiểu Việt ("99,76%") không bị hở như trong phông đơn cách. Cả hai có subset `vietnamese` (đã đo: Host Grotesk và Atkinson Hyperlegible Mono của theme gốc thiếu
  ạ, ế, ộ, ớ, ử… nên không dùng). Muốn đổi phông: kiểm đủ chữ Việt trước (`U+1EA0-1EF9`), tải đủ ba subset, và test `Console: …` đỏ nếu thiếu file.
- **Escape mọi thứ lấy từ nguồn** bằng `esc()`.
- **Tràn hết màn hình,** dừng ở 2560px. Bảng panel tự chia 1, 2, 3 hay 4 cột theo chiều rộng.

Mấy điều skill cấm:
- Nhãn viết hoa toàn bộ hoặc giãn chữ.
- Nối các mẩu thông tin bằng dấu chấm giữa ("4 giờ trước · fetch 3 ngày trước"). Tách thành từng `<span>`,
  hoặc nối bằng dấu phẩy, hoặc xuống dòng.
- Emoji làm icon.
- Card nằm trong card.
- `transition: all`.
- Bỏ viền focus mà không có viền thay thế.

## Chiều rộng cần đẹp

| Máy | Chiều rộng CSS | Bố cục |
|---|---|---|
| Điện thoại, màn ngoài Fold | 360–412 | 1 cột, menu là thanh dưới đáy (dock) |
| Fold mở | ~700 | 1 cột, menu trên đầu thành hàng thứ hai |
| Tablet dọc | 800 | 2 cột |
| Tablet ngang, laptop | 1280–1512 | 3 cột, menu cùng hàng với logo |
| PC | 1920 trở lên | 4 cột |

Điểm ngắt (rem): 40 (dock thành tab), 48 (2 cột), 60 (tab lên hàng logo), 80 (3 cột), 120 (4 cột).

## Thành phần

**Trang nhóm.** `groupPage` bọc panel của mọi module trong `board()`. Một module trả về một hoặc vài
`section(...)`; chúng tự xếp vào lưới. Trang chi tiết (route riêng) tự gọi `board(...)`.

**Vùng chính và vùng phụ (rail).** Một lưới chung cho mọi panel để lại khoảng trống dưới panel ngắn (chiều cao hàng bằng
panel cao nhất), nên trang có panel khác độ cao chia làm hai chồng riêng:
- Một panel vào rail bằng `section(..., { zone: 'rail' })`, hoặc `Module.zone = 'rail'` (panel ở trang nhóm), hoặc
  `Module.todayZone = 'rail'` (khối của module trên Hôm nay), hoặc bọc HTML bằng `rail(html)`. `board()` tự tách các khối
  đó thành `<div class="split">` gồm `.board` (chính) và `.rail`. Trang không có panel nào vào rail vẫn là một lưới như cũ.
- Từ 80rem hai chồng nằm cạnh nhau (rail rộng tới 26rem, không dưới 20rem; chính chia 2 cột ở mọi chiều rộng: panel của nó
  rộng, cột thứ ba chỉ để lại ô trống); dưới 80rem rail xuống sau chính (2 cột từ 48rem, mỗi panel cao theo nội dung). `board(html, { sticky: true })` giữ rail trong tầm nhìn khi cuộn chính (Hôm nay): chỉ dùng khi rail
  thấp hơn chính, nếu không nó phải cuộn riêng.
- Chọn panel vào rail theo độ cao và vai trò: panel hẹp, ngắn, tham khảo. Panel rộng (bảng nhiều cột) ở chính. Mục tiêu là hai
  chồng kết thúc gần nhau; danh sách dài thì giới hạn và gập, đừng để một chồng dài gấp đôi chồng kia.
- `align-items: start` giữ nguyên trong mỗi chồng: panel không bị kéo cho bằng nhau.

**Trang không khung.** Route trả `{ …, bare: true }` thì layout bỏ thanh trên, tab, dock và tiêu đề trang: module tự
viết `h1` và link quay về. Dùng cho chế độ xem toàn màn hình (biểu đồ Report).

**Icon.** `src/core/icon.svg` (tab trình duyệt) và `icon.png` 180px (màn hình chính, `apple-touch-icon`, cũng trả cho
`/favicon.ico`), wordmark trong thanh trên vẽ cùng hình: hub ở giữa, 4 app quanh. Sửa svg thì vẽ lại png bằng Chrome
headless (`--screenshot --window-size=180,180` một trang chỉ có ảnh svg, bỏ `rx` cho ảnh vuông kín).

**Panel.** `section(title, body, note?, id?, { span?, act?, cls? })`:
- `span: 2 | 3 | 'all'`: rộng 2 hay 3 cột (khi lưới có đủ cột), hoặc cả hàng. Dùng cho bảng nhiều cột.
- `act`: HTML đã tin cậy ở bên phải tiêu đề, ví dụ link "Xem chi tiết".
- `cls`: class riêng của module, đặt tên bắt đầu bằng id module (`report-…`) để CSS của module không đụng ai.
- `zone: 'rail'`: panel nằm ở vùng phụ (xem "Vùng chính và vùng phụ").

Panel là một mặt `--paper-2` bo 10px (`--radius-card`), viền 1px `--rule`, không bóng. Không đặt panel hay
thẻ có nền trong panel (thẻ trong thẻ): bên trong chia bằng đường kẻ mảnh (`--rule`), tiêu đề `h3`, hoặc `.kv`; một nhóm ô thuộc cùng một thứ là một `.seam`.

**Hàng tiêu đề giữa các nhóm panel:** `boardHead(title, note?)`, chiếm cả hàng.

**Ô số (tile):** `<a class="tile">` hoặc `<div class="tile">` đặt trong `<div class="tiles">` (1, 2 rồi 4
cột). Bên trong:
- `.tile-name` là tên app, cùng ngày trong một `<span>`;
- `.tile-fig` gồm `.fig` (số lớn, chữ mảnh), `.unit` và `delta()`;
- `sparkline(values, ma7, title)` từ `lib/svg.ts`;
- `<dl class="kv">` là các cặp nhãn và giá trị.

**Số và thay đổi:**
- `.fig` là số lớn (`--text-fig`, 36px, weight 500, chữ số của Hanken rộng đều nên thẳng cột), `.big` là số vừa (`--text-xl`, 22px, weight 500).
- Tiền USD luôn qua `usd(x, digits?)` trong `html.ts`: "2.190 US$", "0,0522 US$" (đơn vị đứng sau, cùng dấu phân cách với mọi số khác
  của hub; "$2.190" bị đọc thành hai đô). Ngày luôn `ddmm()` ("30/11") và giờ "HH:MM", không bao giờ dạng ISO hay "07:16 01-12".
- `delta(x, upIsGood?, label?)` trong `html.ts` tô màu theo tốt hay xấu và có sẵn ▲▼. Report có hàm `delta`
  riêng cho các chỉ số mà giảm mới là tốt.

**Bảng:**
- Bọc bảng trong `<div class="scroll">` để bảng cuộn ngang trên điện thoại. Cột đầu tự giữ lại khi cuộn
  dưới 48rem.
- Cột số dùng `class="num"`.
- Ô văn bản dài dùng `td.wrap`.
- Không có viền ngoài. Tiêu đề cột viết hoa chữ đầu, nhỏ, màu `--muted`.

**Danh sách:** `<ul class="list">`, các dòng ngăn bằng đường kẻ mảnh. Trong một dòng:
- `.row` là hàng flex có xuống dòng;
- `.sub` là dòng phụ nhỏ hơn, thêm `.muted` để làm mờ.

**Cảnh báo:** `<ul class="alerts">`, mỗi `li` là `.alert-text` (một `pill(tone, chữ)` và nội dung, chữ thường, không phải link) và một
link `.alert-go` "Xem" riêng dẫn tới đúng chỗ (neo `#id` của panel hay biểu đồ, không phải đầu trang). `alertList()` trong `core/pages.ts`:
trên điện thoại chỉ ba dòng đầu hiện (mọi dòng Gấp và lỗi nguồn luôn hiện: `urgent()`, cũng là số đỏ trên tab), phần còn lại gập sau "Xem thêm N" bằng một checkbox và nhãn của nó,
không script; từ 48rem hiện hết, từ 120rem chia hai cột. Lỗi hệ thống đi qua `plainError()` (tiếng Việt, mỗi nguồn một lý do);
bảng Nguồn dữ liệu ở Vận hành giữ nguyên chữ gốc.

**Chip và thẻ:**
- `pill(tone, text)`, với tone là `ok | warn | bad | info | mute`, là chip **trạng thái** (viền 1px, bo 4px, nền nhạt theo nghĩa: `warn` hổ phách, `info` xanh lạnh). Không bao giờ là nhãn phân loại
  hay số đếm; nhãn loại viết chữ thường.
- `.tag` là mã, version hay tên tham số, chữ đơn cách, viền mảnh.

**Lưới chỉ số nhỏ:**
- `.facts` tự chia cột.
- Bên trong, mỗi mục là `<div><span class="label">nhãn</span>giá trị</div>`.

**Form:**
- Ô nhập và nút cạnh nhau cao bằng nhau (`--control-h`, 40px; 44px khi chạm), bo 6px (`--radius-inner`); `textarea` cũng 6px, nền `--paper-3`.
  Viền ô nhập dùng `--control`; viền focus là `outline` hiện ngay.
- Nút: `button` là nút chính hổ phách đặc (mỗi màn một), `.ghost` là nút viền, `.danger` là nút viền đỏ. Một nút làm đổi file
  hay xoá thì không đứng cạnh nút gửi cùng cỡ: bọc trong `<details>` mở ra một dòng nói điều sắp xảy ra cùng nút thật
  ("Duyệt và làm" ở trang task), và nút huỷ là `.danger`. Một link trông như nút là `<a class="btn ghost">`, không viết lớp riêng.
- Nhóm nút đặt trong `.inline`.
- Mỗi ô nhập cần `<label>` hoặc `aria-label`.
- Form có file: `enctype="multipart/form-data"`, `<input type="file">` trong `<label>`. Server đọc các trường như cũ
  (`req.form`, token CSRF vẫn kiểm) và đưa file vào `req.files`; route tự kiểm file là gì (develop: theo byte đầu).
  `develop/paste.js` thêm dán và kéo thả cho ô `input[type=file][name=images]` đầu tiên trên trang (chữ gợi ý cũng do
  script thêm, nên không có script thì không hứa); ô cần `data-max` là số ảnh tối đa.
  Ô có thể thêm `data-preview="<id>"` (chỗ đặt hình xem trước) và `data-hint="<id textarea>"` (gợi ý thêm vào placeholder
  thay vì một dòng chữ), như khung trả lời của trang task.

**Trang task, các quy ước nhỏ** (owner 01/12): `#latest` là tin mới nhất không phải của Hệ thống (tin đang chờ bạn đọc); một
tin mới của Claude cao hơn khoảng trống trên khung trả lời thì trang cuộn tới ĐẦU tin đó, không tới cuối; panel "Các bước" gập
bước dài hơn 70 ký tự bằng `<details>` và dựng `code` từ dấu backtick; sau 3 lần hỏi tin mới thất bại `chat.js` ghi "Mất kết
nối, đang thử lại"; task chờ bạn mà lượt vừa rồi lỗi có chip "Lượt lỗi" (bảng) và ", lượt vừa rồi lỗi" (Đang chờ bạn); trang
Build không tự tải lại khi đã liệt kê máy (ô cổng không bị xoá). Trang tự cập nhật bằng script trả `live: true`: đồng hồ ghi
"Cập nhật trực tiếp" thay vì "Không tự làm mới".

**Bảng task Develop** (owner 01/12, dựng lại theo Console cùng ngày): đầu trang không có tiêu đề, chỉ một dòng "Claude đang rảnh / đang làm N task" và hai nút. Ba làn
(Chờ bạn, Claude đang làm, Xong gần đây) là các ô của **một `.seam`**, mỗi task là một hàng ngăn bằng đường 1px (không còn thẻ viền trong làn): số, tên, và hai dòng
trích tin Claude vừa viết ở bên trái; chip trạng thái, tuổi (cam khi chờ quá 24 giờ) và chi phí ở bên phải. **Làn đang chờ bạn có vạch hổ phách bên trái** (rỗng thì không có);
Claude đang làm là chữ thường, kèm dòng việc đang làm (file đang đọc) màu xanh lạnh đơn cách; Xong là cột mờ (trạng thái, repo, tuổi, tiền), hiện 8 rồi link
"Xem tất cả" tới `/develop/all` (cùng kiểu hàng, thêm cột trạng thái; ô tìm theo số hay chữ không dấu, không script). Từ 64rem làn của bạn nằm bên trái, Claude đang làm trên Xong ở bên phải. Jira nằm ở rail.

**Gập trên điện thoại** (`fold()` trong `develop/index.ts`, dùng cho Trạng thái và Các bước của trang task): `<section class="panel
develop-foldable"><details class="develop-fold" data-fold="…"><summary class="panel-head">`. Dưới 60rem nó là một dòng bấm mở (dòng gập của
Trạng thái mang chip, số task, tiền, Context %; dính dưới thanh trên khi gập, ở dưới 40rem); từ 60rem CSS ép nội dung hiện
(`::details-content { content-visibility: visible }`) và tắt summary. Trình duyệt chưa có `::details-content` (trước Chrome 131, Safari 18.4):
`@supports` giữ nguyên dòng gập ở màn rộng, nên vẫn bấm mở được, chỉ không mở sẵn. `chat.js` giữ mục đang mở khi nó thay panel (`data-fold`), nếu không mỗi lần số đổi là đóng.

**Khung trả lời của trang task** (owner 09/11): dính ở đáy màn hình khi cuộn tin (`position: sticky`, trên dock ở điện
thoại), nền cùng màu panel. Trong một khung bo tròn: hình xem trước, ô chữ tự cao theo nội dung (`field-sizing: content`,
tối đa 40% màn hình), rồi một thanh: nút Ảnh, chip chế độ chạy (icon và nhãn rút gọn, mở ra thì chiếm một hàng), hai nút.
Link vào trang task kết thúc bằng `#latest` (id của tin mới nhất), nên trang mở ở tin mới nhất mà không cần script.
Ô mở suốt lượt chạy: tin gửi lúc Claude đang làm hay đang chờ việc nền đi thẳng vào phiên (`data-state` của form:
`reply`, `queued`, `live`, `waiting`, `cancel`; chế độ chạy và "Duyệt và làm" chỉ hiện ở `reply`). `chat.js`: Enter gửi trên
máy có bàn phím (Shift+Enter xuống dòng; bàn phím cảm ứng thì Enter xuống dòng, Ctrl/⌘+Enter gửi; không gửi khi bộ gõ đang
soạn dấu), gửi bằng `fetch` (`/send?js=1` trả `{ok, why}`), hỏi `/develop/task/:id/live?after=<id>` mỗi 2 giây khi có lượt
(15 giây khi không) để thêm tin mới, bong bóng "Claude đang…" (`#typing`), thay panel `#live`, `#status`, `#steps`; theo tin
mới khi đang ở cuối, không thì hiện nút "Tin mới bên dưới"; giữ nháp trong `localStorage`; nút "Chép" trên tin của Claude.
Gõ `/` ở đầu ô: danh sách lệnh và skill (`#compose-cmds`, `role=listbox`, nằm trong khung, trên ô chữ, nên khung cao dần
lên từ chỗ của nó). Danh sách lấy một lần từ `/develop/task/:id/commands` và lọc theo chữ đang gõ, tối đa 8 dòng; mỗi
dòng cao ít nhất 44px, gồm tên, gợi ý tham số và mô tả (2 dòng). Trên bàn phím: mũi tên chọn, Enter hoặc Tab chèn, Esc
đóng. Trên điện thoại: chạm để chèn; không có dòng nào được chọn sẵn, nên Enter vẫn là xuống dòng. Ô chữ không báo được là
danh sách đã mở, nên một dòng ẩn `aria-live="polite"` (`#compose-cmds-n`, `.develop-sr`) đọc "N lệnh. Mũi tên hoặc chạm để
chọn". Cmd/Ctrl+Enter vẫn gửi, kể cả khi danh sách đang mở.

**Context của task** (D25): ở khung Trạng thái, dưới hai số Chi phí và Lượt Claude. Gồm số "45k / 200k, 23%", thanh
`progress.develop-bar` (màu cảnh báo `--warn` từ 75%, `develop-bar-warn`) và nút viền "Compact" (gửi `/compact`, khoá khi
có lượt đang chạy). Vừa compact thì ghi "Vừa compact, trước đó X", không có thanh. Thẻ task ở bảng có nhãn cảnh báo
"Context N%" cạnh nhãn trạng thái khi từ 75% trở lên.

**Hội thoại:** là một bản ghi, không phải bong bóng: mỗi tin cách nhau bằng đường 1px, người gửi và giờ ở một cột 9rem từ 48rem (`.who`). `.msg.me` (tin của bạn) có
**vạch hổ phách bên trái** (bạn là người); panel đang chạy có vạch xanh lạnh, chấm "đang gõ" xanh lạnh. Trạng thái và Các bước là một mặt cạnh hội thoại từ 60rem; từ 100rem hội thoại
tối đa 64rem và cột trạng thái 28rem, đều từ mép trái. Khi "Duyệt và làm" đang mở, nút của nó là nút chính và Gửi chuyển thành nút viền.

**Markdown Claude viết:** `md(text)` trong `core/md.ts` trả về `<div class="md">…</div>`. Nó escape mọi đoạn trước,
chỉ tạo link `https`, dựng bảng bằng `.scroll`/`.num`/`.wrap` sẵn có. Chữ nhiều dòng do Claude viết (trả lời, báo
cáo) thì dùng hàm này; chữ người gõ thì giữ nguyên bằng `esc()`.

**Biểu đồ:**
- `lineChart(...)` vẽ đường theo ngày, MA7 xanh lạnh (`--c-ma7` = `--cool`), MA28 xám nét đứt (`--c-ma28`). Biểu đồ là số đo nên xanh lạnh, không bao giờ hổ phách; hai đường phân
  biệt được ngay nhờ nét đứt (và nhãn cuối đường), không nhờ một màu dữ liệu thứ hai. Số ngày trên trục và `title` của vùng rê chuột
  viết "dd/mm, tên: giá trị", giá trị thiếu là "chưa có" (không dấu gạch dài).
- `bigChart(...)` là bản toàn màn hình: vùng vẽ giãn theo khung CSS cho (`preserveAspectRatio="none"`, nét không giãn),
  nhãn trục, số cuối và vạch mốc là HTML đặt theo %, nên giữ cỡ chữ dù điện thoại cầm dọc hay ngang hay màn 2560px.
  Đặt nó trong một khung có chiều cao (Report: `.report-zoom-chart`).
- Report: mỗi thẻ biểu đồ có link "Phóng to", và bấm vào chính biểu đồ cũng mở trang
  `/report/app/<app>/chart/<id>?d=14|30|90|180|all`. Trang đó là trang `bare`, màn đầu chỉ có biểu đồ, bảng số ở dưới.
- `sparkline(...)` là biểu đồ nhỏ không trục.
- `.charts` là lưới cho các thẻ biểu đồ. Trang app của Report chia mỗi nhóm thành `.report-cards` trên lưới 12 cột: `spans(n, max)`
  tính số cột cân bằng (4 thẻ = 2×2 ở 3 cột) và hàng cuối chia đều hàng, nên không hàng nào có ô trống. Dưới thanh tab app có một hàng chip
  nhảy tới từng nhóm (`.report-jump`, HTML thường); 15 thẻ "Ads theo format" nằm trong `<details>` đóng sẵn.

**Ẩn bớt:** `<details><summary>…</summary>…</details>`.

**Trống, lỗi:**
- `empty(text)` cho chỗ chưa có gì.
- `stale(slot, now)` cho lỗi của lần chạy cuối, giữ số cũ bên dưới.

## Chạm, bàn phím, hiệu năng

- **Chạm:** với `(pointer: coarse)` mọi thứ bấm cao 44px: nút và ô nhập (`--control-h`), tab, `summary`, link trong `.list`, `.crumb`,
  `.panel-head .act` và "Xem" của cảnh báo. Thêm một loại mục bấm mới thì thêm vào khối coarse ở cuối `style.ts`.
- **Bàn phím:** mỗi trang có link "Tới nội dung" là điểm Tab đầu tiên (`.skip`, đưa focus vào `<main id="main" tabindex="-1">`); trang task có thêm
  "Tới ô trả lời" ở đầu hội thoại. Viền focus của tab không bị dải cuộn cắt (`outline-offset: -2px`). Không tự focus ô trả lời lúc mở trang:
  phím cách để cuộn sẽ gõ vào ô.
- **Không che focus (WCAG 2.4.11):** `scroll-padding-bottom` bằng chiều cao dock dưới 40rem, và 12rem trên trang task (khung trả lời dính; về 0 khi focus nằm trong khung, nếu không Chrome cuộn trang xuống từng phím để "thấy" con trỏ), nên một link hay nút tới bằng Tab luôn cuộn ra khỏi chỗ bị che. Nút chép tin của Claude và các nút "Xác nhận", "Sửa", "Bỏ" ở Theo dõi có tên đọc được kèm giờ hay tên đợt (màn hình đọc không nghe hàng chục nút giống hệt nhau).
- **Panel là lưới một cột co được** (`grid-template-columns: minmax(0, 1fr)`): một `<details>` đã mở chứa bảng không kéo panel rộng hơn điện thoại (trước đó bị cắt mất cột số ở 360px, review 01/12).
- **High contrast và in:** `forced-colors` thêm viền cho nút, chip và tab hiện hành (màu nền bị thay mất); khi in, khung trả lời của trang task ẩn.
- **Nén:** `server.ts encode()` nén gzip (`node:zlib`) mọi trả lời chữ trên 1 KB khi trình duyệt nhận; trang Hôm nay 134 KB còn 26 KB. Không
  tách CSS ra file riêng (đổi CSP) và không lọc CSS theo trang (CSS của một module có khi được module khác dùng).

## Hợp đồng responsive của từng trang

| Trang | Điện thoại (<40rem) | 48 đến 80rem | ≥80rem | ≥120rem |
|---|---|---|---|---|
| Hôm nay | Cần để ý 3 dòng + "Xem thêm N", số 4 app, rồi Đang chờ bạn | 2 cột; rail xuống sau, 2 cột | chính 2 cột + rail dính 20 đến 26rem | tile 4 một hàng, cảnh báo 2 cột |
| Vận hành | Cần xử lý, rồi từng panel (hộp chỉ khi cần bạn, còn lại là mục sổ); nguồn dữ liệu chỉ hàng lỗi | 2 cột | chính + rail (panel hẹp, ngắn, cả `market`) | như 80rem |
| Develop (bảng) | Chờ bạn, Xong (hàng gọn), Jira | các làn là ô của một `.seam` (hai hay ba làn) | + Jira ở rail | như 80rem |
| Develop (task) | thanh trạng thái dính, Các bước và Trạng thái gập, hội thoại sát mép | một cột (40rem), hai cột (48rem) | cột chính + cột phụ dính; hội thoại tối đa 64rem | cột phụ 28rem |

## Bảng token (Console)

| Token | Vai trò | Ghi chú |
|---|---|---|
| `--paper`, `--paper-2`, `--paper-3` | nền trang, mặt panel, mặt sâu nhất | OKLCH, hai chế độ theo máy; `--raised` là bí danh của `--paper-2` |
| `--ink`, `--ink-2`, `--muted` | chữ chính, phụ, mờ | `--muted` ≥4,5:1 trên cả ba nền (test) |
| `--rule`, `--rule-2`, `--control` | đường kẻ, đường đậm (dòng được chọn), viền ô nhập và nút viền | `--control` ≥3:1 (WCAG 1.4.11); `--rule-2` chỉ ~2,1:1, nên không dùng cho viền của một điều khiển |
| `--accent`, `--accent-fill`, `--accent-ink`, `--accent-soft` | hổ phách làm chữ, làm nền nút, chữ trên nền nút, nền nhạt | người: chờ owner, nút chính, hiện hành |
| `--cool`, `--cool-soft` | xanh lạnh làm chữ và đường, nền nhạt | số đo: chỉ số, biểu đồ, phiên bản |
| `--good/warn/bad` và `-bg` | trạng thái | luôn kèm chữ hay ký hiệu; `--warn` cùng màu hổ phách |
| `--c-raw`, `--c-ma7`, `--c-ma28`, `--c-grid` | biểu đồ | MA7 là `--cool`, MA28 xám đứt nét |
| `--font`, `--mono` | Hanken Grotesk, Reddit Mono | xem Nguyên tắc |
| `--radius-card/inner/xs/pill` | bo 10 / 6 / 4 / 4 | panel 10, nút và ô nhập 6, chip 4 (không còn viên thuốc) |
| `--shadow-card`, `--shadow-raised` | không bóng; vòng 1px | vật nổi được phân biệt bằng đường kẻ |
| `--space-*`, `--gap`, `--gutter` | nhịp 4px | `--gap` đổi theo chiều rộng |

Thành phần dùng chung đã đổi dáng (selector giữ nguyên): `.panel` (một bậc trên nền, viền 1px, không bóng), `.seam` (các ô cắt từ một mặt, ngăn bằng đường 1px, thay cho hàng thẻ rời),
`.pill` (chip trạng thái: viền 1px, bo 4px, nhạt theo nghĩa; không còn viên thuốc đặc), `.count` (hổ phách), tab chữ với đường hổ phách 2px ở mép thanh (không icon; dock điện thoại giữ icon),
`button` (hổ phách, một nút chính một màn) và `.ghost` (viền), ô nhập trên `--paper-3` với viền focus hiện ngay (không `transition` trên `box-shadow`), `.alert-go` ("Xem": link chữ xanh lạnh). Màu nhấn (owner 01/12, "ít màu quá, chỗ cần nhấn cũng màu trắng"): số lớn (`.fig`, `.big`), id, phiên bản (`.measured`, `.tag`) và link đi vào dữ liệu ("Xem", link ở đầu panel, crumb) là xanh lạnh; nhãn tab hiện hành, đầu làn Chờ bạn và nền ấm 9% của panel đang cần bạn (`.needs-you`) là hổ phách.

## CSS riêng của module

Một module có thể có `css: string` (xem `Module` trong `src/core/types.ts`); hub nối nó vào sau stylesheet
chung. Mọi selector phải bắt đầu bằng class riêng của module (`.develop-board …`), chỉ dùng token, và viết
mobile trước với các điểm ngắt ở trên.

## Xem thử

Chạy một hub xem thử cạnh hub thật. Nó không chạy bộ lấy số nào và không mở cổng của extension:

```
PORT=8790 HUB_PAUSE='*' node src/main.ts                                # đọc data/ thật, chỉ để xem
PORT=8791 HUB_PAUSE='*' HUB_DATA=/đường/dẫn/bản-sao node src/main.ts    # dùng một bản sao của data/
```

Trên Windows (PowerShell, một cửa sổ mới vì biến còn lại tới khi đóng): `$env:PORT=8790; $env:HUB_PAUSE='*'; node src/main.ts`

Chụp ảnh trước và sau cho một PR: `BASE=http://127.0.0.1:8791 node scripts/shots.mjs jobs.txt thư-mục` (thêm `TOUCH=1` để màn cảm ứng, cho các quy tắc 44px; mỗi dòng của jobs.txt:
`slug /route rộng cao|full light|dark`; dùng Chrome qua DevTools nên chiều rộng đúng như ghi, kể cả 390). Nên chụp ở 390, 820,
1440, 1920, 2560 và một ảnh chế độ tối.

Trang chỉ đọc lại code khi khởi động lại tiến trình (CSS của module cũng vậy). Cần dữ liệu mẫu (ví dụ task Develop) thì dùng
`HUB_DATA` trỏ vào một bản sao, đừng ghi vào `data/hub.db` thật.

## Trang Vận hành, Phản hồi, Thông báo (Console, 01/12)

- **Vận hành, "một panel là hộp chỉ khi nó cần bạn":** `src/modules/ledger.ts` (`needsYou`, `ledger`, `ledgerCss`) cho mọi module Vận hành một quy tắc: panel có cảnh báo, bộ lấy số đang lỗi hay
  session đang chờ bạn dưới 12 giờ là một panel có mặt nền; còn lại là một **mục sổ yên lặng** (đường kẻ mảnh phía trên, không nền, tiêu đề nhỏ). Trang dẫn bằng "Cần xử lý" và các panel đang có chuyện,
  phần còn lại ngắn. Hàng gọn: Usage mỗi hạn mức một dòng, Crash 24h mỗi app một tên, `.big` crash-free và một dòng đếm, Remote Config mỗi app một dòng, Agent là tiêu đề cộng dự án và tuổi,
  `market` ở rail để hai chồng kết thúc gần nhau. Đồng hồ đo (`meter`) xanh lạnh, hổ phách từ 80% ngưỡng, đỏ ở ngưỡng; hổ phách không còn là màu dữ liệu. Các dòng "Chờ bạn" có vạch hổ phách (người).
- **Phản hồi:** hộp thư là một sổ theo app; số đếm đầu trang là link thường, không chip. Mỗi dòng: người gửi, giờ, **chữ của chính user** (tiêu đề là mẫu của form, nên để sau), rồi link tiêu đề nhỏ và mờ kèm tag.
  Chữ Ả Rập, Hindi căn trái. Chỉ chủ đề crash và thanh toán còn chip hổ phách, các chủ đề khác là chữ. Panel trang Play là một hàng mỗi app, điểm đánh giá thẳng mép phải.
- **Chuông:** trên thanh trên, trước đồng hồ (`.top-end`), ô bấm 44px, số chưa đọc là `.count` hổ phách (tin mới, không phải lỗi). Chỉ hiện khi một module đặt `bell.href`; trang `bare` không có.
- **Trang `/ops/notify`:** panel "Thông báo đẩy" đứng trước (trên điện thoại nút bật không bị đẩy xuống dưới 100 thông báo), rồi "Đã báo" là **sổ theo ngày**: mỗi ngày giờ VN một `h3`
  ("Hôm nay", "Hôm qua", dd/mm) kèm số dòng trên một đường kẻ; mỗi dòng có giờ HH:MM ở cột đơn cách riêng (giờ đầy đủ trong `title`), tiêu đề gạch chân, chip trạng thái và hai dòng nội dung
  (nội dung nhiều phần ghi mỗi phần một dòng, hiển thị thôi: thông báo gửi đi không đổi); dòng chưa đọc có vạch hổ phách. "đã đẩy tới N máy" không in (chỉ khi đáng chú ý: yên lặng, lỗi, đang gửi).
  Bộ lọc là hai tab chữ gạch chân hổ phách ở tab hiện hành, link phía server ("Tất cả", "Gấp và Cần xem" = `?tone=bad,warn`; 100 dòng tính sau khi lọc). Mở trang không lọc là đã đọc hết, trang lọc chỉ
  đánh dấu các dòng nó hiện; trang không tự tải lại. Từ 80rem công tắc đẩy dính, từ 120rem danh sách rộng 3 trong 4 cột. "Máy đã bật": dòng của máy đang xem có "(máy này)" (`push.js` tìm dòng theo `data-device`, id do hub trả khi lưu;
  trang không bao giờ mang endpoint đẩy). Chưa có nút tắt: owner chọn chỉ đánh dấu (plan 19f), thêm khi owner muốn.
- **Script `push.js`** (owner duyệt Web Push 09/11, cần script để đăng ký): không có nó thì trang vẫn liệt kê, chỉ không
  bật được thông báo đẩy. Chữ đặt bằng `textContent`. Không gọi `subscribe()` thật khi kiểm thử (nó đăng ký với dịch vụ
  đẩy của Google): xem thử bằng cách thay `PushManager.prototype.subscribe` trong trang.
- **Chỗ trống đã ghi:** không có logic cho một dòng thông báo tải lỗi riêng, hộp thư rỗng vì lỗi (chỉ dòng `stale` chung), hoàn tác "Đã xem" ở `/ops/agents/seen`. Giá trị thiếu ở nhiều chỗ là "chưa có" (không dấu gạch dài: Hallmark 19).

## Trang Theo dõi (module `track`)

Dựng lại 01/12 theo Console (D35): kết luận là chữ lớn nhất của thẻ, không còn chip màu đặc.
- **Bảng:** mỗi đợt đang chạy một panel (`.track-card`); một đợt đứng một mình thì rộng cả hàng và tách hai cột khi đủ rộng (`track-solo`), nhiều đợt
  nằm cạnh nhau trong các cột của bảng. Đầu thẻ là **dòng kết luận** `verdictLine()` (cũng đầu panel "B so với A" của trang một đợt):
  `.track-word` ("B tốt hơn", "B kém hơn", "Chưa thấy khác biệt", "Tạm thời: …") cộng mức chênh `.track-verdict` kèm khoảng 95%. Chỉ xanh hay đỏ
  khi đã kết luận và có kết quả tốt hay xấu; còn tạm thời hay chưa khác biệt là màu chữ thường. Dưới đó là chỉ số chính, "Đã kết luận ngày X"
  hay "Kết luận từ ngày X". Rồi biểu đồ mức chênh (chỉ số chính và ba chỉ số chính phụ `HEADLINE` trên cùng một trục), A và B (`.tag`, đơn cách), từ lúc nào
  (giờ VN), thanh tỉ lệ user mới mỗi nhánh (`.track-split`, vạch là tỉ lệ kỳ vọng), SRM, số đến ngày nào và cũ bao nhiêu.
  **Chip chỉ còn cho trạng thái thật:** "Lỗi" (một chip cho mỗi lần chạy hỏng, mỗi nguồn lỗi là một dòng chữ), "SRM", "So trước/sau" và chip trạng thái trang một đợt.
  Nhãn nguồn, A/B, "Chia đúng" và "Chưa đủ số" là chữ thường.
- **Gợi ý:** một sổ, mỗi gợi ý một hàng (tên và nguồn, A và B, giờ, ghi chú). "Xác nhận" là nút viền (hổ phách nằm ở nút chính của trang một đợt chưa có kết luận),
  "Dùng giờ dữ liệu", "Sửa" và "Bỏ" là nút chữ gạch chân. 5 gợi ý mới nhất hiện, phần còn lại trong `<details class="track-more">` "Cũ hơn (N)", gom theo app
  khi quá 8; mỗi gợi ý có `id="sg-<id>"` và "Bỏ" đưa về gợi ý kế tiếp. Từ 80rem panel này nằm cạnh "Khác", từ 120rem rộng ba cột.
- **Dòng thời gian 30 ngày:** một hàng mỗi app; **phiên bản mới là hình thoi xanh lạnh, đợt phát hành Play là hình thoi rỗng**, các mốc khác là mực trung tính,
  đợt so sánh là thanh nhạt xanh lạnh bấm được; làn cao 48px để chạm được. "Các mốc gần đây" mở sẵn ở điện thoại, gập từ 40rem.
- **Hai nhánh:** **B là `--cool` nét liền, A là xám nét đứt** (nhánh gốc); luôn có chú thích và nhãn cuối đường, không chỉ màu. Hổ phách không dùng cho đường dữ liệu.
- **Biểu đồ `xyChart`** (`lib/svg.ts`): trục x là số (giờ, ngày từ lúc cài), dựng như `bigChart` (vùng vẽ giãn, chữ HTML giữ cỡ), nên cần một khung có chiều cao
  (`.track-xy { height: 13rem }`); màu và độ dày nét do class của module (B dày hơn A). Cột nhãn cuối đường 6,5rem làm vùng vẽ còn khoảng 170px ở 390px.
- **Mức chênh:** `.track-forest` là một `<ul>` với một hàng trục, mỗi chỉ số một thanh khoảng tin cậy trên trục đối xứng quanh 0 (chỉ số đủ mẫu); chỉ số chính
  đi đầu, màu xanh lạnh và đậm hơn, và chỉ chuyển xanh lá hay đỏ khi đã kết luận. Bố cục đổi theo chiều rộng của chính danh sách (container query), không theo cửa sổ.
- **Form đợt:** `input[type=datetime-local]` theo giờ VN (module tự có bản sao của kiểu ô nhập, `.track-fields input[type=datetime-local]`), ô
  "Số ngày trước khi kết luận" (1–28, mặc định 7). Lưu form giữ giờ RC chính xác tới giây khi phút không đổi.
- **Tổng quan của đợt:** `.kv` và `.tag` trong `.track-aside` được xuống dòng (condition RC dài như `AB_NativeCollap_Close_1103` không kéo rộng panel ở 360 px).
  Một gợi ý chưa có kết luận đặt "Tổng quan" lên đầu, nơi có nút "Xác nhận" hổ phách.
- **Chỗ trống đã ghi:** màn một đợt chưa có logic cho lỗi khi tải riêng, hoàn tác "Bỏ" hay "Xác nhận"; không có kết luận khi chỉ số chính chưa có số (thẻ chỉ hiện sự kiện).

## Trang Report (module `report`)

- **`/report`, panel "Hôm qua của N app":** **DAU dẫn đầu** từng hàng, cỡ lớn (36px từ 80rem); mỗi chỉ số, DAU cũng vậy, có số, mũi tên và đường nhỏ 30 ngày dưới nó (owner 01/12: giữ đường nhỏ ở cả sáu chỉ số). Đường cơ sở thẳng hàng qua các cột.
  Từ 120rem bảng giữ bề rộng đọc 96rem, ghi chú và sổ lần chạy nằm cạnh. Điện thoại: mỗi app là một khối, DAU và đường ở trên, các số còn lại hai cột (ba cột từ 40rem). Sổ lần chạy là chữ có dấu tích; chỉ bước lỗi hay chưa cấu hình vẫn là chip. "Bất thường" là chip hổ phách (độ lệch, không phải lỗi).
- **Hôm nay:** `today()` của report vẽ bốn app thành một mặt `.seam`. Một `.seam` cần hàng cuối đầy, nếu không ô trống lộ màu đường kẻ (4 app vừa 1, 2 và 4 cột).
- **`/report/app/<id>`:** mỗi nhóm biểu đồ là một `.seam` (không phải 46 panel); chip nhảy nhóm là link thường; dòng đọc đặt số bên trái và hai mũi tên bên phải;
  nơi chip hay cảnh báo trỏ tới (`:target`) có vạch hổ phách bên trái; chữ trục co theo bề rộng ô và biểu đồ dừng ở 64rem. Trang phóng to: link quay lại là `.btn.ghost` với mũi tên vẽ bằng CSS, mốc là bảng ngày và nhãn.
- **Đã ghi, chưa làm:** trang từng app và trang phóng to không có thông báo "dữ liệu cũ" hay "lần chạy lỗi" (chỉ panel `/report` có), và không có trạng thái lỗi riêng cho một biểu đồ mà truy vấn hỏng.
