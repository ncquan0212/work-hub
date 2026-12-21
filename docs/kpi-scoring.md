# Cách tính điểm KPI công ty

Hub từng có module `kpi` (D31, 19/11–11/12/2026) tự chấm điểm các app mỗi sáng. Owner bỏ module ngày 11/12: điểm đã xem
được ở chỗ khác. File này giữ lại cách tính, theo trang bảng điểm công ty ngày 25/11/2026 (sheet "[Falcon App] Bộ chỉ
số đánh giá chất lượng sản phẩm"). Code cũ: `git show a885dc6:src/modules/kpi/score.ts`.

## Công thức

- **Ba thang:** IAA, Hybrid, IAP. Thang chính của app theo cột Type của sheet; app D0 tính là IAA. Mỗi thang ra 100
  điểm khi mọi chỉ số vừa đạt chuẩn.
- **Điểm một chỉ số** = trọng số × 100 ÷ tổng trọng số của thang × mức đạt.
- **Mức đạt** = thực tế ÷ chuẩn. ANR, Crash (càng thấp càng tốt): chuẩn ÷ thực tế (0 thì đạt 100%). Ads toàn màn hình của
  IAA là một khoảng 30–40%: trong khoảng thì 100%, dưới thì thực tế ÷ 30%, trên thì 40% ÷ thực tế.
- **Trần mức đạt** (cột Max của sheet):
  - 100% cho 4 chỉ số chất lượng (ANR, Crash, Rating, Use Feature/Home), Tỷ lệ thấy paywall, Ads toàn màn hình,
    Subscription share và IMPDAU user chưa trả tiền của thang IAP;
  - 130% cho các chỉ số kiếm tiền còn lại (sheet để trống Trial-to-Paid và hai chỉ số gia hạn: cũng 130%).
- **Thiếu số:** 0 điểm.
- **Mẫu quá nhỏ:** một tỷ lệ chỉ được chấm khi mẫu số đủ 1.000 user (Subscription share: 100 giao dịch mới). Chỉ số
  thiếu mẫu ngồi ngoài, các chỉ số còn lại của thang chia nhau điểm của nó (tổng trọng số tính lại không có nó).
- **Màu tổng:** từ 100 là đạt chuẩn, 70–99 gần đạt, dưới 70 chưa đạt.

## Chuẩn · trọng số

| Chỉ số | IAA | Hybrid | IAP |
|---|---|---|---|
| ANR (thấp hơn) | 0,3% · 1 | 0,3% · 1 | 0,3% · 1 |
| Crash (thấp hơn) | 0,2% · 1 | 0,2% · 1 | 0,2% · 1 |
| Rating | 4,2 · 1 | 4,5 · 1 | 4,5 · 1 |
| Use Feature/Home | 50% · 1 | 85% · 1 | 80% · 1 |
| IMPDAU | 12 · 2 | 8 · 2 | — |
| IMPDAU user chưa trả tiền | — | — | 5 · 1 |
| Ads toàn màn hình | 30–40% · 1 | 30% · 1 | — |
| Native CTR | 15% · 1 | — | — |
| Retention D1 | 8% · 2 | 12% · 2 | — |
| Tỷ lệ thấy paywall | 35% · 1 | 60% · 1 | 85% · 1 |
| Paywall conversion | — | — | 8% · 2 |
| Paid User D7 | 0,05% · 1 | 0,5% · 2 | — |
| Tỷ trọng doanh thu IAP | 5% · 1 | 20% · 2 | — |
| Subscription share | — | — | 60% · 1 |
| Trial-to-Paid | — | — | 50% · 2 |
| Gia hạn gói tuần 1 → 2 | — | — | 50% · 1 |
| Gia hạn gói tuần 2 → 3 | — | — | 60% · 1 |

Tổng trọng số: IAA 13, Hybrid 14, IAP 13. Ví dụ: Retention D1 trên thang IAA tối đa 2 × 100 ÷ 13 = 15,4 điểm; đạt 6%
(chuẩn 8%) thì được 15,4 × 0,75 = 11,5.

## Số lấy ở đâu

| Chỉ số | Định nghĩa | Cửa sổ |
|---|---|---|
| ANR, Crash | Tỷ lệ user gặp ANR / văng app (user-perceived) của Play Console | 28 ngày |
| Rating | "Điểm đánh giá mặc định trên Google Play" ở Play Console | hiện tại |
| Use Feature/Home | User mới vào Home có event tính năng chính ÷ user mới vào Home (trang công ty chia cho mọi user mới) | 7 ngày |
| IMPDAU | Lượt `ad_revenue` ÷ tổng DAU theo ngày (`session_start` hoặc `app_foreground`) | 7 ngày |
| Ads toàn màn hình | Lượt inter, app open, reward ÷ tổng lượt hiện | 7 ngày |
| Native CTR | Click ÷ lượt hiện quảng cáo native (số của AdMob) | 7 ngày |
| Retention D1 | Cohort cài 8 → 2 ngày trước, user quay lại `retention_day = 1` | |
| Tỷ lệ thấy paywall | User mới có `iap_purchase_show` ÷ user mới | 7 ngày |
| Paywall conversion | User thấy paywall rồi mua ÷ user thấy paywall | 7 ngày |
| Paid User D7 | Cohort cài 13 → 7 ngày trước, mua trong `retention_day` 0–6 | |
| Tỷ trọng doanh thu IAP | IAP (gộp trừ hoàn tiền) ÷ (IAP + ads) | 30 ngày |
| Subscription share | Sub mới ÷ (sub mới + mua đứt mới) | 30 ngày |
| Trial-to-Paid, gia hạn | Trang công ty nhập tay | |

Câu EQL của trang: artifact `MNhF4nZCod3yXRnRqV6FWt`, dashboard Databuckets 9157 "KPI Scorecard (Claude)"; bản hub dùng ở
`git show a885dc6:src/modules/kpi/queries.ts`.
