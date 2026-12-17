# Feature Specification: Calendar Month-Gridのcancellation semantics

**Feature Branch**: `004-calendar-month-grid`

**Created**: 2026-09-18

**Status**: Current behavior contract

**Input**: GitHub Issue #505、およびIssue #493で記録された確定済みのCatalog / My Calendar product decision。

## 権限境界

この文書はCatalogの月表示における中止の意味を定める。
Issue #505は引き続きcanonicalな変更意図です。architecture文書、実装、test、data schema、CIはそれぞれの責務を維持し、この文書では
重複して記述しません。

個人の参加予定に基づく表示は廃止した。

## User Scenarios & Testing _(mandatory)_

### User Story 1 - 公開されたCatalog情報を閲覧する (Priority: P1)

Catalogを閲覧する利用者として、公開されたEvent情報をmonth gridに表示したい。これにより、cancellationによってEventがcatalogから
ひそかに消えないようにします。

**Independent Test**: canceledされた単日Event、Occurrenceがcancelledの単日Event、cancelledされた複数日Eventを表示し、月ごとのcount、
band、cancellation cueを比較します。

**Acceptance Scenarios**:

1. **Given** 単日Eventがcancelledされた状態で、**when** その月を表示すると、**then** Catalog publication countに含まれたままである。
2. **Given** activeなEventのOccurrenceがcancelledされた状態で、**when** その月を表示すると、**then** EventはCatalog publication countに
   含まれたままである。countはOccurrenceごとではなくEventごとである。
3. **Given** 複数日Eventがcancelledされた状態で、**when** rangeを表示すると、**then** bandは表示され続け、cancelled状態を識別できる。
4. **Given** cancelledされたEventまたはOccurrenceがselected-day detailで利用可能な状態で、**when** 利用者がdetailを開くと、**then**
   cancelled状態を引き続き識別できる。

## Requirements _(mandatory)_

- **FR-001**: Catalog month gridは、cancelled Eventとcancelled Occurrenceに関連するEventを含む公開済みEventを表さなければならない。
- **FR-002**: Catalogの単日countはEventごとに1回Eventを数えなければならず、activeのみを対象とするcancellation filterを適用したり、
  Occurrence countにしたりしてはならない。
- **FR-003**: cancelledされたCatalogの複数日Eventは、そのrangeで表され続け、識別可能なcancelled状態を示さなければならない。
- **FR-004**: Catalog selected-day detailはmonth-grid countまたはband projectionとは独立して引き続き利用可能でなければならず、該当時には
  cancellationを識別できなければならない。

## 対象範囲の境界

この仕様の対象はCatalogの月表示、中止表示、
月表示とselected-day detailの関係だけです。

EventまたはOccurrence schema、cancellation write、Participation lifecycle、Personal Schedule semantics、calendar navigation、weekday convention、
実装構造は定義しません。

## Success Criteria _(mandatory)_

- **SC-001**: 代表的なすべてのmonth-grid caseで、cancelledされたCatalog Eventはpublication countまたはrange bandに引き続き表示されます。
- **SC-004**: Catalog bandとselected-day detailで中止状態を識別できる。

## Assumptions

- product calendar dateは既存のAsia/Tokyo conventionに従います。

- month gridは引き続きtap targetを限定したcalendarです。この仕様はkeyboard grid navigationや新しいcalendar interaction modelを追加しません。
