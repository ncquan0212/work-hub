# work-hub: giao diện

Hướng dẫn cho agent (hoặc owner) viết hay sửa phần hiển thị của một module. Hệ màu, chữ và bố cục nằm ở
`src/core/style.ts`; khung trang ở `src/core/layout.ts`; các hàm dựng HTML dùng chung ở `src/core/html.ts`.
Thiết kế theo skill [hallmark](https://github.com/nutlope/hallmark), theme Ultraviolet, kiểu "app screen"
(09/11/2026). [Astryx](https://github.com/meta/astryx) chỉ để tham chiếu mẫu bố cục (decisions.md D34): không dùng component,
font hay CSS của nó. Bảng ánh xạ token ở cuối file.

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
- **Hai chế độ màu** theo cài đặt máy: sáng (lavender) và tối (night). Token tự đổi, module không cần làm gì.
- **Một màu nhấn tím** cho thứ đang chọn, nút chính, focus, đường MA7. Xanh, vàng, đỏ chỉ để báo trạng thái
  (tốt, cần xem, xấu), luôn đi kèm chữ hoặc ký hiệu (▲▼, "Gấp", "lỗi"), không bao giờ chỉ có màu.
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

Panel là một mặt `--paper-2` bo 12px (`--radius-card`), viền 1px `--rule` và bóng nhẹ (`--shadow-card`). Không đặt panel hay
thẻ có nền trong panel. Bên trong chia bằng đường kẻ mảnh (`--rule`), tiêu đề `h3`, hoặc `.kv`.

**Hàng tiêu đề giữa các nhóm panel:** `boardHead(title, note?)`, chiếm cả hàng.

**Ô số (tile):** `<a class="tile">` hoặc `<div class="tile">` đặt trong `<div class="tiles">` (1, 2 rồi 4
cột). Bên trong:
- `.tile-name` là tên app, cùng ngày trong một `<span>`;
- `.tile-fig` gồm `.fig` (số lớn, chữ mảnh), `.unit` và `delta()`;
- `sparkline(values, ma7, title)` từ `lib/svg.ts`;
- `<dl class="kv">` là các cặp nhãn và giá trị.

**Số và thay đổi:**
- `.fig` là số lớn (`--text-fig`, 32px, weight 500), `.big` là số vừa (`--text-xl`, 22px, 600).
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
- `pill(tone, text)`, với tone là `ok | warn | bad | info | mute`, là chip trạng thái có nền nhạt.
- `.tag` là mã, version hay tên tham số, chữ đơn cách, viền mảnh.

**Lưới chỉ số nhỏ:**
- `.facts` tự chia cột.
- Bên trong, mỗi mục là `<div><span class="label">nhãn</span>giá trị</div>`.

**Form:**
- Ô nhập và nút cạnh nhau cao bằng nhau (`--control-h`, 40px; 44px khi chạm), bo 8px (`--radius-inner`); `textarea` cũng 8px.
  Viền ô nhập và nút viền dùng `--control`, không phải `--rule-2`.
- Nút: `button` là nút chính tím đặc (mỗi trang chỉ một), `.ghost` là nút viền, `.danger` là nút viền đỏ. Một nút làm đổi file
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

**Bảng task Develop** (owner 01/12): đầu trang không có tiêu đề, chỉ một dòng "Claude đang rảnh / đang làm N task" và hai nút. Cột
"Claude đang làm" chỉ có khi có việc (hai cột Chờ bạn 3fr, Xong 2fr, hay ba cột bằng nhau); thẻ Chờ bạn có hai dòng trích tin Claude
vừa viết, thanh bước chỉ khi đã có bước xong, tuổi chuyển cam khi chờ quá 24 giờ; Xong gần đây là các hàng một dòng, hiện 8 rồi link
"Xem tất cả" tới `/develop/all` (mọi task, ô tìm theo số hay chữ không dấu, không script). Jira nằm ở rail.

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

**Hội thoại:** `.msg` cho tin của Claude, `.msg.me` cho tin của bạn (căn phải, nền tím nhạt), `.who` là dòng
người gửi.

**Markdown Claude viết:** `md(text)` trong `core/md.ts` trả về `<div class="md">…</div>`. Nó escape mọi đoạn trước,
chỉ tạo link `https`, dựng bảng bằng `.scroll`/`.num`/`.wrap` sẵn có. Chữ nhiều dòng do Claude viết (trả lời, báo
cáo) thì dùng hàm này; chữ người gõ thì giữ nguyên bằng `esc()`.

**Biểu đồ:**
- `lineChart(...)` vẽ đường theo ngày, MA7 tím (`--c-ma7`), MA28 xanh ngọc nét đứt (`--c-ma28`). Một màu nhấn tím là luật cho giao diện; biểu đồ
  cần hai đường phân biệt được ngay, nên MA28 có màu dữ liệu riêng (tím và tím nhạt trượt ngưỡng phân biệt của skill dataviz).
- `bigChart(...)` là bản toàn màn hình: vùng vẽ giãn theo khung CSS cho (`preserveAspectRatio="none"`, nét không giãn),
  nhãn trục, số cuối và vạch mốc là HTML đặt theo %, nên giữ cỡ chữ dù điện thoại cầm dọc hay ngang hay màn 2560px.
  Đặt nó trong một khung có chiều cao (Report: `.report-zoom-chart`).
- Report: mỗi thẻ biểu đồ có link "Phóng to", và bấm vào chính biểu đồ cũng mở trang
  `/report/app/<app>/chart/<id>?d=14|30|90|180|all`. Trang đó là trang `bare`, màn đầu chỉ có biểu đồ, bảng số ở dưới.
- `sparkline(...)` là biểu đồ nhỏ không trục.
- `.charts` là lưới cho các thẻ biểu đồ. Trang app của Report chia mỗi nhóm thành `.report-cards` trên lưới 12 cột: `spans(n, max)`
  tính số cột cân bằng (4 thẻ = 2×2 ở 3 cột) và hàng cuối chia đều hàng, nên không hàng nào có ô trống. Dưới thanh tab app có một hàng chip
  nhảy tới từng nhóm (`.report-jump`, HTML thường); 15 thẻ "Ads theo format" nằm trong `<details>` đóng sẵn. Bảng Điểm KPI ở `/report`
  xếp lại thành khối dưới 48rem (`table.restack`, ô Điểm đứng thứ hai).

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
- **High contrast và in:** `forced-colors` thêm viền cho nút, chip và tab hiện hành (màu nền bị thay mất); khi in, khung trả lời của trang task ẩn.
- **Nén:** `server.ts encode()` nén gzip (`node:zlib`) mọi trả lời chữ trên 1 KB khi trình duyệt nhận; trang Hôm nay 134 KB còn 26 KB. Không
  tách CSS ra file riêng (đổi CSP) và không lọc CSS theo trang (CSS của một module có khi được module khác dùng).

## Hợp đồng responsive của từng trang

| Trang | Điện thoại (<40rem) | 48 đến 80rem | ≥80rem | ≥120rem |
|---|---|---|---|---|
| Hôm nay | Cần để ý 3 dòng + "Xem thêm N", số 4 app, rồi Đang chờ bạn | 2 cột; rail xuống sau, 2 cột | chính 2 cột + rail dính 20 đến 26rem | tile 4 một hàng, cảnh báo 2 cột |
| Vận hành | Cần xử lý, rồi từng panel; nguồn dữ liệu chỉ hàng lỗi | 2 cột | chính + rail (panel hẹp, ngắn) | như 80rem |
| Develop (bảng) | Chờ bạn, Xong (hàng gọn), Jira | hai hay ba lane | + Jira ở rail | thẻ Chờ bạn nhiều cột |
| Develop (task) | thanh trạng thái dính, Các bước và Trạng thái gập, hội thoại sát mép | một cột (40rem), hai cột (48rem) | cột chính + cột phụ dính; hội thoại tối đa 60rem | cột phụ 28rem |

## Bảng ánh xạ token (Astryx để tham chiếu)

| Hub | Astryx | Ghi chú |
|---|---|---|
| `--paper`, `--paper-2`, `--paper-3` | nền trang, mặt panel, mặt lõm | OKLCH, hai chế độ theo máy |
| `--ink`, `--ink-2`, `--muted` | chữ chính, phụ, mờ | `--muted` ≥4,5:1 trên `--paper-2` và `--paper-3` (test) |
| `--rule`, `--rule-2`, `--control` | đường kẻ, viền, viền điều khiển | `--control` ≥3:1 (WCAG 1.4.11) |
| `--accent`, `--accent-fill` | màu nhấn làm chữ, làm nền | nền mang chữ trắng dùng `--accent-fill` |
| `--good/warn/bad` và `-bg` | trạng thái | luôn kèm chữ hay ký hiệu |
| `--radius-card/inner/xs` | bo 12/8/6 | đồng tâm |
| `--space-*`, `--gap`, `--gutter` | nhịp 4px | `--gap` đổi theo chiều rộng |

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

## Trang Thông báo và chuông (module `notify`)

- **Chuông:** trên thanh trên, trước đồng hồ (`.top-end`), ô bấm 44px, số chưa đọc màu nhấn tím (tin mới, không phải lỗi;
  số đỏ của "Hôm nay" vẫn là việc cần để ý). Chỉ hiện khi một module đặt `bell.href`; trang `bare` không có.
- **Trang `/ops/notify`:** panel "Thông báo đẩy" đứng trước (trên điện thoại nút bật không bị đẩy xuống dưới 100 thông báo),
  rồi "Đã báo" (mới nhất trước, chip "Mới" và vạch tím bên trái cho thông báo chưa đọc). Hai chip lọc ở đầu danh sách là link
  phía server ("Tất cả", "Gấp và Cần xem" = `?tone=bad,warn`; 100 dòng tính sau khi lọc). Mỗi ngày giờ VN một `h3` ("Hôm nay", "Hôm
  qua", dd/mm) kèm số dòng, dòng chỉ ghi HH:MM (giờ đầy đủ trong `title`); tiêu đề thông báo gạch chân; "đã đẩy tới N máy" không
  in (chỉ in khi đáng chú ý: yên lặng, lỗi, đang gửi). Mở trang không lọc là đã đọc hết, trang lọc chỉ đánh dấu các dòng nó hiện;
  trang không tự tải lại. Tablet: hai panel cạnh nhau; từ 80rem danh sách rộng 2 cột. "Máy đã bật": dòng của máy đang xem có "(máy này)" (`push.js` tìm dòng theo `data-device`, id do hub trả khi lưu; trang không bao giờ mang endpoint đẩy). Chưa có nút tắt: owner chọn chỉ đánh dấu (plan 19f), thêm khi owner muốn.
- **Script `push.js`** (owner duyệt Web Push 09/11, cần script để đăng ký): không có nó thì trang vẫn liệt kê, chỉ không
  bật được thông báo đẩy. Chữ đặt bằng `textContent`. Không gọi `subscribe()` thật khi kiểm thử (nó đăng ký với dịch vụ
  đẩy của Google): xem thử bằng cách thay `PushManager.prototype.subscribe` trong trang.

## Trang Theo dõi (module `track`)

- **Bảng:** mỗi đợt đang chạy một panel (`.track-card`), một đợt đứng một mình thì rộng cả hàng ở 48 đến 80rem (`track-solo`). Đầu thẻ là
  dòng kết luận `verdictLine()` (cũng đầu panel Tổng quan của trang một đợt): chip luôn có nền, chỉ số chính, mức chênh B so với A kèm
  khoảng 95%, và "Đã kết luận ngày X" hay "Kết luận từ ngày X"; trước ngày đó chip ghi "Tạm thời: …" màu xám. Chỉ số chính không lặp
  lại thành một hàng bên dưới; các chỉ số khác màu trung tính, cột kết luận ghi "Tham khảo", chỉ số chính gắn "(chính)" ở thẻ, biểu đồ
  mức chênh và bảng đầy đủ. Dưới đó: A và B, từ lúc nào (giờ VN), thanh tỉ lệ user mới mỗi nhánh (`.track-split`, vạch là tỉ lệ kỳ
  vọng), chip SRM, ngày kết luận, số đến ngày nào và cũ bao nhiêu (cũng khi RC đã dừng đợt mà đợt vẫn mở). Rồi panel gợi ý (nút, không
  ô chữ, vì trang nhóm tự tải lại): 5 gợi ý mới nhất hiện, phần còn lại trong `<details class="track-more">` "Cũ hơn (N)", gom theo app
  khi quá 8; mỗi gợi ý có `id="sg-<id>"` và "Bỏ" đưa về gợi ý kế tiếp (không về đầu panel). Dòng thời gian 30 ngày (một hàng mỗi app,
  mốc là hình CSS kèm `title`, đợt là thanh bấm được; gợi ý không vẽ vì đã có danh sách ở trên); "Các mốc gần đây" mở sẵn ở điện thoại,
  gập từ 40rem (hai bản, CSS hiện một); panel "Khác". Nút sửa là `<a class="btn ghost">`, "Ghi đợt mới" là nút chính.
- **Hai nhánh:** A là `--ink-2` nét đứt (nhánh gốc), B là `--accent`; luôn có chú thích và nhãn cuối đường, không chỉ màu.
  Hub chưa có cặp token màu phân loại thứ hai: kiểm bằng validator của skill dataviz, xám/tím trượt ngưỡng chroma, tím/tím
  nhạt trượt ngưỡng phân biệt, nên dùng nét đứt làm mã hoá phụ.
- **Biểu đồ `xyChart`** (`lib/svg.ts`): trục x là số (giờ, ngày từ lúc cài), dựng như `bigChart` (vùng vẽ giãn, chữ HTML
  giữ cỡ), nên cần một khung có chiều cao (`.track-xy { height: 13rem }`); màu nét do class của module.
- **Mức chênh:** `.track-forest`, trục đối xứng quanh 0 theo các chỉ số đủ mẫu; điểm vượt trục rỗng ruột, số bên cạnh là giá trị.
  Chỉ chỉ số chính có màu xanh/đỏ, và chỉ khi đã kết luận.
- **Form đợt:** `input[type=datetime-local]` theo giờ VN (stylesheet chung chưa có kiểu cho loại ô này: module tự thêm), ô
  "Số ngày trước khi kết luận" (1–28, mặc định 7). Lưu form giữ giờ RC chính xác tới giây khi phút không đổi.
- **Tổng quan của đợt:** `.kv` và `.tag` trong `.track-aside` được xuống dòng (condition RC dài như
  `AB_NativeCollap_Close_1103` không kéo rộng panel ở 360 px).

## Trang Điểm KPI (module `kpi`)

Vẽ như trang KPI của công ty (owner 25/11), bằng token của hub.
- **Panel:** 4 ô đếm trên bảng (chấm màu, nhãn, số; không nền), bảng có chip thang chính, user mới 7 ngày, điểm thang chính
  cùng thanh `progress.kpi-bar` trên một hàng, chữ "Đạt chuẩn / Gần đạt / Chưa đạt" bên dưới. Thang phụ in nhạt.
- **Trang `/report/kpi/:app`:** 3 ô tổng (thang chính viền tím), dòng mẫu 7 ngày, "Cách tính điểm" gập trong `details`. Mỗi chỉ
  số: tên, mô tả, nguồn, giá trị, rồi mỗi thang một ô `.kpi-chip` tô nền theo mức đạt (`--good-bg`, `--warn-bg`, `--bad-bg`;
  chưa có số `--mute-bg`), luôn kèm chữ "Đạt N%" và điểm, nên màu không đứng một mình. Thang chính viền tím và ghi ", chính".
  Thang không tính chỉ số, hay chỉ số chưa đủ mẫu: ô viền nét đứt, không nền. Quá trần: chip "Vượt trần" và "thật N%, tính
  M%" (không cho chỉ số chất lượng). Ô này là chip trạng thái như `pill`, không phải thẻ, nên được có nền trong panel.
- 3 ô thang nằm cùng hàng ở mọi chiều rộng (360 px vẫn vừa, chữ trong ô tự xuống dòng); từ 60rem chúng sang bên phải tên.
