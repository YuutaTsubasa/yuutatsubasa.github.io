---
title: "從零做一個作業系統，以 Rust 為例：#4 記憶體地圖、分頁與 heap"
slug: bluebolt-os-04
date: "2026-12-01"
time: "23:30"
category: workshop
excerpt: "讀懂 UEFI 留下的記憶體地圖，看 CPU 怎麼用四層分頁表把虛擬位址翻成實體位址，接住 page fault，再跟 UEFI 要 4 MiB 做成自己的 heap，讓 Box、Vec、String 終於能用 — Vol. 949 的直播講義。"
tags: ["Rust", "作業系統", "OSDev", "UEFI", "QEMU", "BlueBolt OS", "Workshop", "教學"]
series: bluebolt-os
ep: 4
stack: ["Rust nightly", "x86_64 crate", "linked_list_allocator", "QEMU"]
streams: [949]
links:
  - label: "linked_list_allocator crate 文件：LockedHeap"
    url: "https://docs.rs/linked_list_allocator/0.10.6/linked_list_allocator/struct.LockedHeap.html"
  - label: "x86_64 crate 文件：OffsetPageTable"
    url: "https://docs.rs/x86_64/0.15.5/x86_64/structures/paging/mapper/struct.OffsetPageTable.html"
  - label: "uefi crate 文件：boot::allocate_pages"
    url: "https://docs.rs/uefi/0.41.0/uefi/boot/fn.allocate_pages.html"
  - label: "OSDev Wiki：Paging"
    url: "https://wiki.osdev.org/Paging"
meta:
  status: "PUBLISHED"
  phase: "v1.0"
---

這份講義整理 Vol. 949 直播的內容，是 BlueBolt OS 系列的第四堂。

到[第三堂](/log/bluebolt-os-03)為止，所有東西的大小都要在編譯時決定：鍵盤佇列固定 128 格、字串只能是寫死的 `&str`。這一堂要做出 **heap**，讓 `Vec`、`String`、`Box` 都能用。在那之前，先搞清楚「我們的電腦到底有多少記憶體、每個位址是怎麼對應到記憶體的」。

> 講義裡的程式碼都在 Rust nightly 1.102、`uefi` 0.41、`x86_64` 0.15、`linked_list_allocator` 0.10、QEMU 11.1 上實際跑過，最後的截圖就是直播時寫的那份程式碼。位址會隨著程式碼和 QEMU 設定變動，你跑出來的數字跟講義不一樣是正常的。

整場分成八個部分：

1. **記憶體地圖**：哪些記憶體可以用
2. **分頁**：程式看到的位址，不一定是真的位址
3. **看分頁表**：自己查一個位址對應到哪裡
4. **page fault**：讀了沒有對應的位址會怎樣
5. **heap**：跟 UEFI 先要一塊、交給 allocator
6. **`alloc`**：`Box`、`Vec`、`String` 登場
7. **直播時遇到的問題**
8. **延伸**

## 一、記憶體地圖

上一堂 `exit_boot_services` 回傳了一份 `memory_map`，一直用 `let _ = memory_map;` 放著沒用，現在來看它。它是一張表，每一列是一段連續的記憶體：

| 欄位 | 意思 |
| --- | --- |
| `phys_start` | 這段從哪個位址開始 |
| `page_count` | 有幾頁（一頁 = 4 KiB = 4096 bytes） |
| `ty` | 這段是做什麼的 |

常見的 `ty`：

| 類型 | 意思 | 我們可以用嗎 |
| --- | --- | --- |
| `CONVENTIONAL` | 沒人用的記憶體 | 可以 |
| `LOADER_CODE`／`LOADER_DATA` | 我們的程式本身、我們跟 UEFI 要的記憶體 | 已經在用 |
| `BOOT_SERVICES_CODE`／`DATA` | UEFI 下班前用的 | 可以，下班後就空出來了 |
| `RUNTIME_SERVICES_*` | UEFI 下班後還要用的 | 不行 |
| `ACPI_*`、`MMIO` | 硬體資訊、裝置 | 不行 |

建 `src\memory.rs`：

```rust
use uefi::boot::MemoryType;
use uefi::mem::memory_map::{MemoryMap, MemoryMapOwned};

pub fn print_summary(map: &MemoryMapOwned) {
    let mut usable_pages = 0;
    for (i, desc) in map.entries().enumerate() {
        if i < 8 {
            kprintln!(
                "{:#012x} {:>6} pages {:?}",
                desc.phys_start, desc.page_count, desc.ty
            );
        }

        if desc.ty == MemoryType::CONVENTIONAL
            || desc.ty == MemoryType::BOOT_SERVICES_CODE
            || desc.ty == MemoryType::BOOT_SERVICES_DATA {
            usable_pages += desc.page_count;
        }
    }

    kprintln!("... {} entries in total", map.entries().count());
    kprintln!("usable memory: {} MiB", usable_pages * 4096 / 1024 / 1024);
}
```

- 只印前 8 列，整張表有一百多列，全印會把畫面洗掉。
- `{:#012x}`：16 進位、加 `0x`、總共 12 個字元不夠補 0；`{:>6}` 是靠右對齊、佔 6 格。

`main.rs` 加 `mod memory;`，把 `let _ = memory_map;` 拿掉，改成在 `interrupts::init();` 後面加：

```rust
memory::print_summary(&memory_map);
```

QEMU 預設給 128 MiB 記憶體，印出來應該接近這個數字。把 `run.ps1` 的 QEMU 參數加上 `-m 512M` 再跑一次，數字就會變：

```powershell
& "$qemu\qemu-system-x86_64.exe" `
    -drive "if=pflash,format=raw,readonly=on,file=$qemu\share\edk2-x86_64-code.fd" `
    -drive "format=raw,file=fat:rw:esp" `
    -serial stdio `
    -m 512M
```

注意 `-serial stdio` 後面要**補一個反引號 `` ` ``**（第七節會再講）。

直播時跑出來是這樣：

```
0x0000000000    160 pages CONVENTIONAL
0x0000100000   1792 pages CONVENTIONAL
0x0000800000      8 pages ACPI_NON_VOLATILE
0x0000808000      3 pages CONVENTIONAL
0x000080b000      1 pages ACPI_NON_VOLATILE
0x000080c000      5 pages CONVENTIONAL
0x0000811000    239 pages ACPI_NON_VOLATILE
0x0000900000   3712 pages BOOT_SERVICES_DATA
... 103 entries in total
usable memory: 501 MiB
```

給了 512 MiB，能用的有 501 MiB，剩下的被 ACPI、UEFI 執行期服務和我們自己的程式佔走了。

## 二、分頁：位址不一定是真的

程式裡的指標（例如 `0x1000`）叫**虛擬位址**；記憶體晶片上真正的位置叫**實體位址**。CPU 每讀一次記憶體，都會先查一張表，把虛擬位址翻成實體位址，這張表叫**分頁表（page table）**。

為什麼要多這一層？

- **每支程式都以為自己獨佔記憶體**：兩支程式都用 `0x1000`，其實對應到不同的實體位置，互相看不到。
- **保護**：分頁表可以標「這頁不能寫」、「這頁不能執行」。
- **可以假裝有很多記憶體**：沒有對應的頁，等真的要用時再給（或從硬碟搬回來）。

x86_64 的分頁表有 4 層，每一層 512 格。一個 64 位元的位址拆成這樣：

```
 47      39 38      30 29      21 20      12 11          0
┌─────────┬─────────┬─────────┬─────────┬─────────────┐
│ 第 4 層 │ 第 3 層 │ 第 2 層 │ 第 1 層 │ 頁內位置    │
│ (9 bit) │ (9 bit) │ (9 bit) │ (9 bit) │ (12 bit)    │
└─────────┴─────────┴─────────┴─────────┴─────────────┘
```

像查字典：第 4 層告訴你去哪一本第 3 層、第 3 層告訴你去哪一本第 2 層……最後一層告訴你是哪一頁實體記憶體，再加上頁內位置。

第 4 層的表在哪裡，寫在 CPU 的 **CR3** 暫存器。

**CR3 不是「起點」，虛擬位址也不是「CR3 + 多少」。** CR3 只是第一本字典放在哪裡；位址拆出來的四個數字是「每本字典翻到第幾格」。每一格裡寫的是下一本字典（或最後那一頁記憶體）的實體位址，可以指到記憶體的**任何地方**，比 CR3 前面、後面都可以。拿等一下會印出來的 `main` 位址 `0x1de01fb0` 當例子：

| 部分 | bit | 值 | 意思 |
| --- | --- | --- | --- |
| 第 4 層 | 47～39 | 0 | CR3 那張表的第 0 格 → 拿到第 3 層的表在哪 |
| 第 3 層 | 38～30 | 0 | 那張表的第 0 格 → 拿到第 2 層的表在哪 |
| 第 2 層 | 29～21 | 239 | 那張表的第 239 格 → 拿到第 1 層的表在哪 |
| 第 1 層 | 20～12 | 1 | 那張表的第 1 格 → 拿到**實體頁**的開頭 |
| 頁內位置 | 11～0 | `0xfb0` | 實體頁開頭 + `0xfb0` = 最後的實體位址 |

一路上用到的只有「格子編號」和「格子裡寫的位址」，CR3 本身的數值大小跟 `main` 的位址沒有任何關係。就像圖書館的目錄櫃放在三樓，不代表書都在三樓以上。

> 為了少用幾張表，UEFI 常常用「大頁」：第 2 層的格子直接指到一塊 2 MiB 的實體記憶體，第 1 層那步就省了，後面 21 個 bit 全部當頁內位置。查到的結果一樣。

### UEFI 留給我們的分頁表

UEFI 在交棒之前已經設好分頁表了，而且是**一對一**的：虛擬位址 `0x1234` 就對應實體位址 `0x1234`（identity mapping）。所以到現在為止我們都沒感覺到分頁的存在。

## 三、看分頁表

`x86_64` crate 會幫我們走那四層。`memory.rs` 最上面加三個 `use`：

```rust
use x86_64::registers::control::Cr3;
use x86_64::structures::paging::{OffsetPageTable, PageTable, Translate};
use x86_64::VirtAddr;
```

檔案最後加：

```rust
fn mapper() -> OffsetPageTable<'static> {
    let (l4_frame, _) = Cr3::read();
    let l4 = unsafe { &mut *(l4_frame.start_address().as_u64() as *mut PageTable) };
    unsafe { OffsetPageTable::new(l4, VirtAddr::new(0)) }
}

pub fn show_translation(name: &str, addr: u64) {
    match mapper().translate_addr(VirtAddr::new(addr)) {
        Some(phys) => kprintln!("{:<12} {:#018x} -> {:#x}", name, addr, phys.as_u64()),
        None => kprintln!("{:<12} {:#018x} -> (not mapped)", name, addr),
    }
}

pub fn print_page_table_info() {
    let (l4_frame, _) = Cr3::read();
    kprintln!("CR3 (level 4 table) = {:#x}", l4_frame.start_address().as_u64());
    let l4 = unsafe { &*(l4_frame.start_address().as_u64() as *const PageTable) };
    let used = l4.iter().filter(|entry| !entry.is_unused()).count();
    kprintln!("level 4 entries in use: {} / 512", used);
}
```

- **`mapper`**：`OffsetPageTable` 要知道「實體位址 X 在虛擬位址的哪裡才讀得到」。UEFI 的分頁是一對一的，實體位址可以直接當指標用，所以 offset 是 0。
- **`Cr3::read()`**：回傳第 4 層那張表所在的實體頁（`l4_frame`）和一些旗標，旗標這裡用不到。
- **`translate_addr`**：照第二節的方法走四層，查得到就回傳實體位址，查不到回傳 `None`。
- **`is_unused`**：這一格是空的（沒有指到下一層）。

`main` 裡，接在 `memory::print_summary(&memory_map);` 後面：

```rust
memory::print_page_table_info();
memory::show_translation("main()", main as *const () as u64);
memory::show_translation("stack", &memory_map as *const _ as u64);
memory::show_translation("high half", 0xFFFF_8000_0000_0000);
```

- **`main as *const () as u64`**：函式名稱本身就是函式的位址，轉成指標再轉成數字。
- **`&memory_map`**：`memory_map` 是 `main` 裡的區域變數，放在堆疊上，所以它的位址就是一個堆疊上的位址。

跑起來：

```
CR3 (level 4 table) = 0x1f801000
level 4 entries in use: 2 / 512
main()       0x000000001de01fb0 -> 0x1de01fb0
stack        0x000000001fe65670 -> 0x1fe65670
high half    0xffff800000000000 -> (not mapped)
```

- `main` 和堆疊的位址：左右兩邊一樣，這就是一對一。
- **`main` 的位址比 CR3 還小？** 沒關係，這兩個數字彼此無關：
  - CR3 是「分頁表這張表本身放在哪裡」；`main` 是「我們的程式放在哪裡」。
  - 兩個都是 UEFI 從空的記憶體裡挑一塊放的，誰放前面、誰放後面，看 UEFI 當時怎麼挑。這次堆疊就剛好在 CR3 上面，`main` 在下面。
  - 第二節說過，查表時只用到「格子編號」和「格子裡寫的位址」，CR3 的數值不會加到任何位址上，所以表放在哪裡，都不影響它能指到哪裡。
- **為什麼查完的結果跟原本一樣？** 因為 UEFI 填表時故意這樣填：每一格負責一段虛擬位址，UEFI 就在那一格寫上**同一個數字**的實體位址。例如第 2 層第 239 格負責 `0x1de00000` 開始的 2 MiB，裡面寫的就是 `0x1de00000`。每一格都這樣填，查出來就一定跟原本一樣。換成別的數字，同一個位址就會被翻到別的地方，之後每個程式有自己的分頁表，就是這樣做的。
- `0xFFFF_8000_0000_0000`：很多作業系統把核心放在這種「很高的位址」，但 UEFI 沒有對應到這裡，所以是 `not mapped`。原因是 UEFI 只做一對一：虛擬位址 X 對應實體位址 X。實體位址最多就是記憶體和裝置的範圍（QEMU 的 512 MiB 加上一些裝置位址），根本沒有 `0xFFFF_8000_0000_0000` 這麼大的實體位址可以對。UEFI 自己也只需要一對一就夠用，沒理由多填。核心要放在高位址，是作業系統自己的選擇，得自己在分頁表裡填好對應；BlueBolt 不這樣做，一直用 UEFI 的一對一。

> **為什麼「高的位址」是 `0xFFFF_8000_0000_0000`，不是 `0x8000_0000_0000_0000`？**
>
> 第二節的分頁表只查得到 48 bit（4 層 × 9 bit + 頁內 12 bit），64 bit 位址最上面 16 bit 根本沒用到。x86_64 規定這 16 bit **不能亂填，要全部跟第 47 bit 一樣**：第 47 bit 是 0 就全填 0，是 1 就全填 1。符合規定的位址叫 **canonical address**（標準形式的位址）。所以能用的位址只有頭尾兩段，中間一大片不能用：
>
> | 範圍 | 第 47 bit | 誰在用 |
> | --- | --- | --- |
> | `0x0000_0000_0000_0000`～`0x0000_7FFF_FFFF_FFFF` | 0 | 下半段：一般程式 |
> | （中間全部） | | 不合規定，不能用 |
> | `0xFFFF_8000_0000_0000`～`0xFFFF_FFFF_FFFF_FFFF` | 1 | 上半段：很多作業系統放核心 |
>
> `0x8000_0000_0000_0000` 最上面是 1、第 47 bit 卻是 0，就落在中間那片。CPU 碰到這種位址，連分頁表都不查，直接觸發 general protection fault；`VirtAddr::new` 也會先擋下來 panic。
>
> 為什麼要這樣規定？免得有人把沒用到的 16 bit 拿去偷放資料。這樣以後 CPU 支援更多層分頁表（已經有 5 層、57 bit 的了），舊程式也不會壞掉。

## 四、page fault

讀一個沒有對應的位址會怎樣？CPU 會觸發 14 號中斷 **page fault**，並且把「是哪個位址」放在 **CR2** 暫存器。

`interrupts.rs` 最上面的 `use` 加上 `PageFaultErrorCode`：

```rust
use x86_64::structures::idt::{InterruptDescriptorTable, InterruptStackFrame, PageFaultErrorCode};
```

IDT 加一行：

```rust
idt.page_fault.set_handler_fn(page_fault_handler);
```

和處理函式：

```rust
extern "x86-interrupt" fn page_fault_handler(stack_frame: InterruptStackFrame, error_code: PageFaultErrorCode) {
    use x86_64::registers::control::Cr2;
    kprintln!("EXCEPTION: PAGE FAULT");
    kprintln!("accessed address: {:?}", Cr2::read());
    kprintln!("error code: {:?}", error_code);
    kprintln!("{:#?}", stack_frame);
    loop {
        x86_64::instructions::hlt();
    }
}
```

- page fault 跟 double fault 一樣會多給一個 **error code**，`x86_64` crate 把它包成 `PageFaultErrorCode`，印出來就是一組旗標。
- 處理完不 return，停在 `hlt` 迴圈：我們還沒辦法「補一頁再回去重跑」，直接回去只會再 fault 一次。

**演練**：故意讀那個沒有對應的位址：

```rust
unsafe { core::ptr::read_volatile(0xFFFF_8000_0000_0000 as *const u8) };
```

畫面會告訴你是哪個位址、為什麼（`error code` 裡沒有 `PROTECTION_VIOLATION` 代表「根本沒對應」，有的話代表「有對應但不准這樣用」）。試完記得刪掉。

> 真正的作業系統會在 page fault 時判斷：是程式寫錯（結束它），還是記憶體還沒給（現在給一頁、回去重跑）。後者就是「用多少給多少」的原理。

## 五、heap

`Vec` 要長大的時候，會去問 **allocator**：「給我一塊 N bytes 的記憶體」。標準函式庫的 allocator 是去問作業系統，我們只能自己做一個。

做法：

1. **還在 boot services 的時候**，跟 UEFI 要一大塊記憶體（4 MiB）。類型標成 `LOADER_DATA`，UEFI 下班後也不會收回。
2. 把這塊交給一個 allocator crate 管理，它會記錄哪些部分被借走了。
3. 告訴 Rust：「全程式的 allocator 就是它。」

```powershell
cargo add linked_list_allocator
```

建 `src\allocator.rs`：

```rust
use linked_list_allocator::LockedHeap;

#[global_allocator]
static ALLOCATOR: LockedHeap = LockedHeap::empty();

pub fn init(start: *mut u8, size: usize) {
    unsafe { ALLOCATOR.lock().init(start, size) };
}

pub fn stats() -> (usize, usize) {
    let heap = ALLOCATOR.lock();
    (heap.used(), heap.free())
}
```

- **`#[global_allocator]`**：這個標記告訴 Rust「`Box`、`Vec` 要記憶體時找它」。整個程式只能有一個。
- **linked list allocator**：把「還沒借出去的空間」串成一條鏈結串列。借的時候從串列找一塊夠大的切下來，還的時候放回去。簡單但不快，夠我們用了。
- **`LockedHeap::empty()`**：一開始是空的，要等 `init` 給它一塊記憶體才能用。外面包了一把鎖（`Locked`），因為 allocator 是全程式共用的。
- **`stats`**：回傳（已用，剩下）幾個 bytes，等一下用來看 heap 的狀況。

`main.rs` 加上 `extern crate alloc;`（放在 `#![...]` 那幾行下面）和 `mod allocator;`。

- **`extern crate alloc;`**：Rust 的標準函式庫其實分三層：`core`（什麼都不用，`no_std` 也一直有）、`alloc`（`Box`、`Vec`、`String` 這些要借記憶體的東西）、`std`（檔案、網路、執行緒，要有作業系統）。`no_std` 只自動給 `core`；`alloc` 要自己說「我要用」，這行就是在說這件事。它不用寫進 `Cargo.toml`，因為跟 `core` 一樣是 Rust 內建的。之後用的時候寫 `alloc::vec::Vec`、`alloc::string::String`。
- 光有 `alloc` 還不夠：`Vec` 要記憶體時得有人給，那就是上面的 `#[global_allocator]`。只寫 `extern crate alloc;` 卻沒有 allocator，編譯會失敗，說找不到 global memory allocator。

在 **`exit_boot_services` 之前**要記憶體：

```rust
use uefi::boot::{AllocateType, MemoryType};
const HEAP_PAGES: usize = 1024; // 1024 × 4 KiB = 4 MiB
let heap = boot::allocate_pages(AllocateType::AnyPages, MemoryType::LOADER_DATA, HEAP_PAGES).unwrap();
```

- **`AllocateType::AnyPages`**：放哪裡都可以，讓 UEFI 挑。
- `allocate_pages` 回傳 `NonNull<u8>`，一個保證不是 null 的指標，用 `.as_ptr()` 拿到 `*mut u8`。

`exit_boot_services` 之後、`interrupts::init()` 之前：

```rust
allocator::init(heap.as_ptr(), HEAP_PAGES * 4096);
kprintln!("heap: {:#x}, {} KiB", heap.as_ptr() as u64, HEAP_PAGES * 4);
```

為什麼要在 `interrupts::init()` 之前？中斷一打開，計時器和鍵盤的處理函式隨時會跑；趁中斷還關著的時候把 heap 準備好，最單純。

## 六、`alloc`：Box、Vec、String 登場

`main` 裡，接在第三節那幾行 `show_translation` 後面：

```rust
use alloc::boxed::Box;
use alloc::string::String;
use alloc::vec::Vec;

let boxed = Box::new(1592);
let mut squares = Vec::new();
for i in 0..10 {
    squares.push(i);
}
let mut name = String::from("Blue");
name.push_str("Bolt");

kprintln!("box: {} at {:p}", boxed, boxed);
kprintln!("vec: {:?}", squares);
kprintln!("string: {}", name);
let (used, free) = allocator::stats();
kprintln!("heap used {} bytes, free {} bytes", used, free);
memory::show_translation("boxed", &*boxed as *const i32 as u64);
```

- **`Box::new(1592)`**：把一個數字放到 heap 上，`boxed` 是指向它的指標。`{:p}` 印出指標的位址。
- **`Vec::new()`**：一開始什麼都沒借，`push` 放不下時才跟 allocator 要更大的一塊。
- **`&*boxed as *const i32 as u64`**：`*boxed` 是裡面那個數字，`&` 再取它的位址，轉成數字丟給 `show_translation`。
- 變數叫 `squares`（平方），是因為講義原本寫 `squares.push(i * i);`。直播時寫成 `push(i)`，印出來就是 0 到 9；想看平方就改回 `i * i`。

`alloc` 是 Rust 標準函式庫裡「只需要 allocator、不需要作業系統」的那一部分。整理一下，現在 `main` 從開機到讀鍵盤之前長這樣：

```rust
#[entry]
fn main() -> Status {
    uefi::helpers::init().unwrap();
    serial::SERIAL.lock().init();

    let mut fb = init_graphics();
    console::init(fb);
    kprintln!("BlueBolt OS is booting...");

    use uefi::boot::{AllocateType, MemoryType};
    const HEAP_PAGES: usize = 1024;
    let heap = boot::allocate_pages(AllocateType::AnyPages, MemoryType::LOADER_DATA, HEAP_PAGES).unwrap();

    let memory_map = unsafe { boot::exit_boot_services(None) };
    x86_64::instructions::interrupts::disable();
    kprintln!("Boot services: bye! The machine is ours now.");

    allocator::init(heap.as_ptr(), HEAP_PAGES * 4096);
    kprintln!("heap: {:#x}, {} KiB", heap.as_ptr() as u64, HEAP_PAGES * 4);

    interrupts::init();

    memory::print_summary(&memory_map);
    memory::print_page_table_info();
    memory::show_translation("main()", main as *const () as u64);
    memory::show_translation("stack", &memory_map as *const _ as u64);
    memory::show_translation("high half", 0xFFFF_8000_0000_0000);

    // ……上面 Box、Vec、String 那一段……

    let mut kb = PS2Keyboard::new(ScancodeSet1::new(), layouts::Us104Key, HandleControl::Ignore);
    loop {
        // ……第三堂讀鍵盤的主迴圈，沒有改……
    }
}
```

跑起來：

![BlueBolt OS 第四堂的開機畫面：印出 heap 位址、記憶體地圖前 8 列、usable memory 501 MiB、CR3 與 main、stack、high half 的位址對應，最後是 box、vec、string 和 heap 用量](/images/posts/logs/bluebolt-os-04/04-boot.webp)

最後幾行：

```
box: 1592 at 0x1d9f6000
vec: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
string: BlueBolt
heap used 96 bytes, free 4194208 bytes
boxed        0x000000001d9f6000 -> 0x1d9f6000
```

- `Box` 的位址 `0x1d9f6000` 剛好是開頭印的 heap 起點：它是第一個跟 allocator 借記憶體的。
- **為什麼用了 96 bytes？** 加起來只有 4 + 40 + 8 bytes 的資料，可是：
  - `linked_list_allocator` 每一塊最少給 16 bytes（它要在還回來的空間裡寫「下一塊在哪、有多大」兩個數字），所以 4 bytes 的 `Box` 佔 16。
  - `Vec` 放不下時會**加倍**：容量 4 → 8 → 16，最後那塊是 16 個 `i32` = 64 bytes，舊的那幾塊已經還回去了。
  - `String` 從 `"Blue"` 的 4 bytes 長到 8 bytes，一樣算 16。
  - 16 + 64 + 16 = 96，剩下 4 MiB（4194304）− 96 = 4194208。
- 最後一行：heap 上的位址也是一對一，因為 heap 只是 UEFI 給的一塊普通記憶體。

**演練**：

- 寫一個迴圈一直 `push` 到 `Vec` 裡，push 一百萬個 `u64`。heap 只有 4 MiB，會發生什麼事？（提示：沒有記憶體時 Rust 會呼叫 alloc error handler，最後會走到我們的 panic handler。）
- 把 `HEAP_PAGES` 改大，再試一次。

### 中斷裡不要配置記憶體

`LockedHeap` 裡面也有一把鎖。如果主程式正在 `push`（拿著 allocator 的鎖），中斷處理函式又想 `Box::new`，就會跟上一堂一樣死結。所以**中斷處理函式裡不要用到 heap**，我們的鍵盤佇列刻意用固定大小的陣列，就是這個原因。

## 七、直播時遇到的問題

### 加了 `-m 512M`，記憶體還是 128 MiB

PowerShell 用行尾的反引號 `` ` `` 表示「這個指令下一行還沒完」。原本 `-serial stdio` 是最後一個參數，後面沒有反引號；直接在下一行加 `-m 512M`，它就變成另一行、跟 QEMU 無關的東西，QEMU 還是用預設的 128 MiB，數字不會變。在 `-serial stdio` 後面補一個反引號就好了。

### 其他當場補的說明

第二、三節裡這幾段是直播時被問到、當場補進講義的：

- CR3 不是「起點」，虛擬位址不是「CR3 + 多少」（第二節的拆位址表）
- `main` 的位址比 CR3 還小、一對一為什麼查完跟原本一樣（第三節）
- 為什麼高位址是 `0xFFFF_8000_0000_0000`（canonical address），以及 UEFI 為什麼不對應那裡（第三節）
- `extern crate alloc;` 是什麼、為什麼不用寫進 `Cargo.toml`（第五節）

## 八、延伸

- **自己改分頁表**：`OffsetPageTable` 也有 `map_to`，可以把 `0xFFFF_8000_0000_0000` 對應到 heap 的某一頁，然後真的讀寫它。要注意 UEFI 的分頁表有可能被設成唯讀（CR0 的 WP bit）。
- **bump allocator**：自己寫一個最簡單的 allocator：只會往後借、永遠不還。實作 `GlobalAlloc` trait 的 `alloc` 和 `dealloc` 兩個函式就好。

## 小複習

1. `exit_boot_services` 回傳的記憶體地圖是一張表；`CONVENTIONAL` 和 `BOOT_SERVICES_*` 在 UEFI 下班後都能用。QEMU 用 `-m` 指定記憶體大小。
2. 程式用的是虛擬位址，CPU 查 4 層分頁表翻成實體位址；第 4 層的表在 CR3，位址拆成四個「格子編號」加頁內位置，CR3 的數值不會加到位址上。
3. UEFI 的分頁表是一對一的，所以 `OffsetPageTable` 的 offset 是 0；`0xFFFF_8000_0000_0000` 沒有對應。
4. 64 bit 位址只用 48 bit，上面 16 bit 要跟第 47 bit 一樣（canonical address）。
5. 讀沒有對應的位址會觸發 page fault（14 號），位址在 CR2。
6. heap = 在 boot services 時跟 UEFI 要一塊 `LOADER_DATA`，交給 `#[global_allocator]`；`no_std` 要 `extern crate alloc;` 才能用 `Box`、`Vec`、`String`。
7. allocator 也有鎖，中斷處理函式裡不要配置記憶體。

## 下一堂預告：#5 排程器：好幾件事一起跑

CPU 只有一顆，一次只能做一件事。下一堂要讓好幾個 task 輪流跑，換得夠快，看起來就像同時：開機畫面右上角有轉圈圈、有時鐘，同時還能打字。
