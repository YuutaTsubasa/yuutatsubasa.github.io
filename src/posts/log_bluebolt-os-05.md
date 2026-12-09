---
title: "從零做一個作業系統，以 Rust 為例：#5 排程器：好幾件事一起跑"
slug: bluebolt-os-05
date: "2026-12-08"
time: "23:30"
category: workshop
excerpt: "CPU 只有一顆，卻要同時轉圈圈、走時鐘、讀鍵盤。用 14 行組合語言切換堆疊，替新的 task 擺好一個假的堆疊，做出 round-robin 的合作式排程器 — Vol. 952 的直播講義。"
tags: ["Rust", "作業系統", "OSDev", "UEFI", "QEMU", "BlueBolt OS", "Workshop", "教學"]
series: bluebolt-os
ep: 5
stack: ["Rust nightly", "global_asm!", "spin", "x86_64 crate", "QEMU"]
streams: [952]
links:
  - label: "OSDev Wiki：Context Switching"
    url: "https://wiki.osdev.org/Context_Switching"
  - label: "OSDev Wiki：Scheduling Algorithms"
    url: "https://wiki.osdev.org/Scheduling_Algorithms"
  - label: "OSDev Wiki：System V ABI（呼叫慣例）"
    url: "https://wiki.osdev.org/System_V_ABI"
  - label: "Rust 文件：core::arch::global_asm!"
    url: "https://doc.rust-lang.org/core/arch/macro.global_asm.html"
meta:
  status: "PUBLISHED"
  phase: "v1.0"
---

這份講義整理 Vol. 952 直播的內容，是 BlueBolt OS 系列的第五堂。

[第四堂](/log/bluebolt-os-04)做出了自己的 heap，`Vec`、`Box`、`String` 都能用了。這一堂的目標：開機畫面右上角有一個**轉圈圈**、一個**時鐘**，**同時**你還能打字。

可是 CPU 只有一顆（QEMU 預設就是一顆），一次只能做一件事。所以要讓三件事**輪流**跑，換得夠快，看起來就像同時。每一件事叫一個 **task**（工作），決定輪到誰的叫**排程器（scheduler）**。

> 講義裡的程式碼都在 Rust nightly 1.102、`uefi` 0.41、`x86_64` 0.15、`spin` 0.12、`linked_list_allocator` 0.10、QEMU 11.1 上實際跑過，最後的截圖就是直播時寫的那份程式碼。

整場分成七個部分：

1. **先想清楚**：換人做事，要記住什麼
2. **複習堆疊**：`push`、`pop`、`call`、`ret`
3. **切換**：從 A 換到 B
4. **新的 task**：還沒跑過的 task，要怎麼換過去
5. **輪流跑**：第一次看到兩個 task 輪流印字
6. **轉圈圈和時鐘**
7. **合作式 vs 搶先式**

第一、二節只有觀念，第三節開始寫 `task.rs`，第五節就能跑。

## 一、換人做事，要記住什麼

兩個人共用一張書桌寫作業。A 寫到一半要讓 B 用，A 得先記下「我寫到第幾頁、草稿算到哪」，把自己的東西收走，B 再把自己的東西擺出來。下次輪到 A，照樣擺回去就能接著寫。

CPU 就是那張書桌。一個 task「做到哪裡」只有兩樣東西：

| | 是什麼 | 怎麼換 |
| --- | --- | --- |
| **堆疊** | 區域變數、函式呼叫的記錄 | 每個 task 各有一塊，不用搬，改 `rsp` 就換過去了 |
| **暫存器** | CPU 裡的十幾個變數，大家共用 | 存到自己的堆疊上，輪回來再拿出來 |

所以切換 task 就是：**把暫存器存到自己的堆疊 → 換成別人的堆疊 → 把別人的暫存器拿出來**。

## 二、複習堆疊

`rsp` 暫存器記著「堆疊最後放的那一格在哪裡」。一格 8 bytes，而且 x86 的堆疊**往低位址長**，所以放東西時 `rsp` 會變小：

| 指令 | 做什麼 |
| --- | --- |
| `push rbx` | `rsp` 減 8，把 `rbx` 放進那一格 |
| `pop rbx` | 把那一格拿給 `rbx`，`rsp` 加 8 |
| `call f` | push「下一行的位址」，跳到 `f` |
| `ret` | pop 一格，**跳到那一格寫的位址** |

後放的先拿：先 push `rbx` 再 push `r12`，拿的時候就要先 pop `r12` 再 pop `rbx`。

最後一列是這一堂的關鍵：**`ret` 不知道是誰呼叫它的，它只看堆疊上那一格寫什麼。** 把堆疊換掉，`ret` 就會跳到別的地方。

## 三、切換：從 A 換到 B

`main.rs` 加 `mod task;`，建 `src\task.rs`：

```rust
use core::arch::global_asm;

global_asm!(
    r#"
.global bluebolt_switch
bluebolt_switch:
    push rbp
    push rbx
    push r12
    push r13
    push r14
    push r15
    mov [rdi], rsp
    mov rsp, rsi
    pop r15
    pop r14
    pop r13
    pop r12
    pop rbx
    pop rbp
    ret
    "#
);

unsafe extern "sysv64" {
    fn bluebolt_switch(old_rsp: *mut u64, new_rsp: u64);
}
```

`global_asm!` 讓我們在 Rust 檔案裡直接寫一段組合語言，`.global bluebolt_switch` 給它一個名字；下面的 `extern` 告訴 Rust 這個函式長什麼樣子：把現在的 `rsp` 存到 `*old_rsp`，換成 `new_rsp` 那個堆疊。

`rdi` 和 `rsi` 是兩個暫存器，這裡用來**傳參數**。組合語言沒有參數名稱，所以要先約定好參數放在哪裡；`extern "sysv64"` 的約定是第一個放 `rdi`、第二個放 `rsi`：

| 暫存器 | 對應的參數 | 內容 |
| --- | --- | --- |
| `rdi` | `old_rsp` | 一個**位址**：A 的 `rsp` 要存到哪裡 |
| `rsi` | `new_rsp` | 一個**數字**：B 的 `rsp` 是多少 |

`mov 目的, 來源` 是把右邊放到左邊。`[rdi]` 的中括號是「`rdi` 這個位址指到的記憶體」，跟 Rust 的 `*old_rsp` 一樣。所以 `mov [rdi], rsp` 就是 `*old_rsp = rsp`，`mov rsp, rsi` 就是 `rsp = new_rsp`。

假設 A 呼叫了 `bluebolt_switch`，要換到 B：

| 步驟 | 指令 | 發生什麼事 |
| --- | --- | --- |
| 1 | 6 個 `push` | A 的暫存器存到 **A 的堆疊** |
| 2 | `mov [rdi], rsp` | 記下 A 的堆疊放到哪一格。之後要回到 A，只需要這一個數字 |
| 3 | `mov rsp, rsi` | **換成 B 的堆疊** |
| 4 | 6 個 `pop` | 從 **B 的堆疊**拿回 B 的暫存器（順序跟 push 相反） |
| 5 | `ret` | 從 **B 的堆疊**拿位址跳過去，B 從上次停下來的地方繼續 |

呼叫的是 A，`ret` 回到的卻是 B。等哪天有人切回 A，A 會覺得只是呼叫了一個函式，然後它回來了。

### 為什麼只存 6 個暫存器？

A 是**自己呼叫** `bluebolt_switch` 的，編譯器知道這裡有一次函式呼叫。呼叫函式時誰該保存哪些暫存器，有一套約定叫**呼叫慣例（calling convention）**：大部分由呼叫的人自己先存好，函式只要保證剩下的幾個不變。`extern "sysv64"` 指定用 Linux 那套慣例（System V ABI），剩下的就是 `rbx`、`rbp`、`r12`～`r15` 這 6 個（還有 `rsp`，我們另外存了）。

## 四、新的 task：準備一個假的堆疊

`bluebolt_switch` 換到 B 之後，會 pop 6 格、再 `ret`。如果 B 以前跑過，這些格子是它上次離開時放的。可是**新的 task 從來沒跑過，堆疊是空的**。

解法：幫它擺好那些格子，讓它看起來像「剛剛才離開」。

```
        格子          誰會拿走
高位址  ┌─────────┐ ← top：這塊記憶體的結尾
[8-11]  │ 0       │   沒有人拿（留給 task 函式的 shadow space）
  [7]   │ 0       │   沒有人拿（假的返回位址）
  [6]   │ entry   │   ret → 跳進 task 的函式
  [5]   │ 0       │   pop rbp
  [4]   │ 0       │   pop rbx
  [3]   │ 0       │   pop r12
  [2]   │ 0       │   pop r13
  [1]   │ 0       │   pop r14
  [0]   │ 0       │   pop r15 ← rsp 從這裡開始
低位址  └─────────┘
```

從 `rsp` 開始**由下往上**看，就是 `bluebolt_switch` 後半段的順序：pop 6 次，再 `ret` 跳進 `entry`。

- **[0]～[5] 填 0**：新的 task 還沒用過暫存器，給什麼值都可以。
- **[6] 是 `entry`**：task 函式的位址。
- **[7] 是假的返回位址**：平常用 `call` 進入函式時，`call` 會在這裡放「等一下要回到哪裡」。我們是用 `ret` 跳進去的，沒有人放，所以補一格，讓堆疊的樣子（包含對齊）跟平常一樣。task 的函式永遠不 return，這個 0 不會被用到。

### 寫成程式

`task.rs` 最上面再加幾個 `use`：

```rust
use alloc::boxed::Box;
use alloc::vec;
use alloc::vec::Vec;
use spin::Mutex;
```

檔案最後加 task 和排程器的資料：

```rust
const STACK_SIZE: usize = 64 * 1024;

struct Task {
    name: &'static str,
    rsp: u64,
    _stack: Option<Box<[u8]>>,
}

struct Scheduler {
    tasks: Vec<Box<Task>>,
    current: usize,
}

static SCHEDULER: Mutex<Scheduler> = Mutex::new(Scheduler { tasks: Vec::new(), current: 0 });
```

- **`rsp`**：這個 task 離開時堆疊放到哪一格，就是第三節步驟 2 記下來的數字。
- **`_stack`**：task 的堆疊。程式不會直接讀它，但它要跟著 task 一直活著，記憶體才不會被收回去。名字用底線開頭，編譯器就不會警告沒用到。
- **`current`**：現在輪到第幾個。
- **為什麼是 `Vec<Box<Task>>`**：`bluebolt_switch` 會寫進 `task.rsp` 的位址，所以 `Task` 不能搬家。`Vec` 變長時會搬動裡面的東西；包一層 `Box`，搬的就只是指標。

再加建立 task 的兩個函式：

```rust
pub fn init() {
    SCHEDULER.lock().tasks.push(Box::new(Task { name: "main", rsp: 0, _stack: None }));
}

pub fn spawn(name: &'static str, entry: fn() -> !) {
    let mut stack = vec![0u8; STACK_SIZE].into_boxed_slice();
    let top = (stack.as_mut_ptr() as u64 + STACK_SIZE as u64) & !0xF;
    let rsp = top - 12 * 8;
    unsafe {
        let slots = rsp as *mut u64;
        for i in 0..6 {
            slots.add(i).write(0);
        }
        slots.add(6).write(entry as usize as u64);
        slots.add(7).write(0);
        SCHEDULER.lock().tasks.push(Box::new(Task { name, rsp, _stack: Some(stack) }));
    }
}
```

- **`init`**：把「現在正在跑的這段程式」登記成第 0 個 task。`main` 已經在跑了，有自己的堆疊，所以不用準備。`rsp` 先填 0，第一次從 `main` 切走時，`bluebolt_switch` 會寫進真正的值。
- **`entry: fn() -> !`**：型別規定 task 的函式不能 return。
- **`top - 12 * 8`**：12 格，每格 8 bytes。`slots.add(i)` 就是上圖的第 `i` 格：[0]～[5] 是 6 個暫存器，[6] 是 `ret` 要跳去的地方，[7] 是假的返回位址，[8]～[11] 是 shadow space（見下面）。整塊堆疊本來就是 0，[8]～[11] 不用另外寫。
- 最後一行 `push` 放在 `unsafe` 區塊裡面或外面都可以，它本身不需要 `unsafe`。

### 直播後的修正：shadow space

直播時寫的是 `top - 8 * 8`，跑起來也正常，但其實少留了 4 格。

`bluebolt_switch` 是我們指定用 `sysv64`，可是 task 的函式（`spinner_task` 這些）是普通的 Rust 函式，在 `x86_64-unknown-uefi` 上用的是**微軟的呼叫慣例（Win64）**。Win64 規定：呼叫函式的人要在返回位址**上面**多留 32 bytes（4 格）的 **shadow space**，被呼叫的函式可以把參數暫存在那裡。

平常用 `call` 呼叫時，編譯器會自己留。我們是用 `ret` 跳進 task 函式的，沒有人留，所以要在假的返回位址上面自己多擺 4 格。只擺 8 格的話，task 函式一用 shadow space，就會寫到 `top` 上面、這塊堆疊以外的 heap，弄壞別的資料。剛好沒用到就不會出事，所以直播時看不出來。

多 4 格之後，`ret` 跳進 task 函式時 `rsp` 是 `top - 40`，除以 16 餘 8，跟用 `call` 進到函式時一樣，對齊也沒問題。

`spawn` 的前兩行有點繞，拆開來看：

1. **`vec![0u8; STACK_SIZE].into_boxed_slice()`**：跟 heap 要 64 KiB，拿來當這個 task 的堆疊。堆疊沒什麼特別，就是一塊普通的記憶體，`rsp` 指過去就能用。`into_boxed_slice` 把 `Vec` 變成長度固定的 `Box<[u8]>`，以後不可能再變長，也就不會搬家。（不寫 `Box::new([0u8; STACK_SIZE])`，是因為它可能先在**現在的**堆疊上做出 64 KiB，再搬到 heap。）
2. **`開頭 + STACK_SIZE`**：這塊記憶體的**結尾**。堆疊往低位址長，所以要從結尾開始用。
3. **`& !0xF`**：往下對齊到 16 的倍數。`0xF` 是二進位的 `1111`，`!` 反過來變成「最低 4 個 bit 是 0，其他都是 1」，`&` 之後最低 4 個 bit 就被清掉。x86_64 的函式假設堆疊有照規定對齊，不然有些指令會當機。往下而不是往上，是因為往上會超出這塊記憶體。

```
開頭           0x59ea008
+ 64 KiB       0x59fa008   ← 結尾，不是 16 的倍數
& !0xF         0x59fa000   ← top，最後 8 bytes 不用
```

## 五、輪流跑

`task.rs` 最後加：

```rust
pub fn yield_now() {
    let (old_rsp, new_rsp) = {
        let mut s = SCHEDULER.lock();
        if s.tasks.len() < 2 {
            return;
        }

        let prev = s.current;
        s.current = (prev + 1) % s.tasks.len();
        let old_rsp = &mut s.tasks[prev].rsp as *mut u64;
        let new_rsp = s.tasks[s.current].rsp;
        (old_rsp, new_rsp)
    };

    unsafe { bluebolt_switch(old_rsp, new_rsp) };
}
```

- **`yield`** 是「讓」的意思：我先讓出 CPU，換下一個；輪回來時，從呼叫 `yield_now` 的地方繼續。
- **`(prev + 1) % len`**：0 → 1 → 2 → 0 → ……一個一個輪，叫 **round-robin**。
- **切換之前一定要先放開鎖**：`s` 在大括號結束時消失，鎖就放開了。如果拿著鎖切走，下一個 task 一呼叫 `yield_now` 就會永遠等那把鎖。

### 先試試看

`main.rs` 加一個 task，放在 `main` 外面：

```rust
fn hello_task() -> ! {
    for i in 1..=3 {
        kprintln!("  hello {}", i);
        task::yield_now();
    }
    loop {
        task::yield_now();
    }
}
```

`main` 裡，`let mut kb = ...` 前面加：

```rust
task::init();
task::spawn("hello", hello_task);
for i in 1..=3 {
    kprintln!("main {}", i);
    task::yield_now();
}
```

跑起來會看到：

```
main 1
  hello 1
main 2
  hello 2
main 3
  hello 3
```

兩個迴圈都只跑到一半就換人，輪回來時還記得自己的 `i` 數到幾。**`i` 沒有不見，因為它在各自的堆疊（或存起來的暫存器）裡。**

> 如果 QEMU 直接當掉或一直重開機，先檢查 push 和 pop 的順序有沒有剛好相反，再檢查 `slots` 的 6 和 7 有沒有寫反。

## 六、轉圈圈和時鐘

剛才的 `hello_task`，和 `main` 裡測試用的 `task::init();`、`spawn`、迴圈都可以刪掉了：下面會在 `main` 裡重新寫一次正式的版本。`task::init();` 只能跑一次，跑兩次會登記兩個 `main`，第二個的 `rsp` 是 0，一切過去就當機。

### 等一段時間

轉圈圈每 0.1 秒動一次，所以 task 要會「等」。等的時候不要佔著 CPU，一直讓給別人。`task.rs` 最後加：

```rust
pub fn sleep_ticks(ticks: u64) {
    let until = crate::interrupts::ticks() + ticks;
    while crate::interrupts::ticks() < until {
        yield_now();
    }
}

pub fn names() -> Vec<&'static str> {
    SCHEDULER.lock().tasks.iter().map(|t| t.name).collect()
}
```

- **`sleep_ticks`**：等幾個 tick（第三堂把計時器設成每秒 100 次，所以 1 tick = 10 毫秒），等的時候一直 `yield_now` 讓別人跑。
- **`names`**：列出所有 task 的名字，等一下印出來確認。

### 直接畫在畫面上

`kprint!` 只能接著印字，不能指定位置。`console.rs` 最後加一個函式，把畫面借給別人畫：

```rust
pub fn with_fb<R>(f: impl FnOnce(&mut Framebuffer) -> R) -> Option<R> {
    x86_64::instructions::interrupts::without_interrupts(|| {
        CONSOLE.lock().as_mut().map(|c| f(c.framebuffer()))
    })
}
```

用法是 `console::with_fb(|fb| { 用 fb 畫東西 });`。它幫你拿鎖、關中斷（原因跟第三堂的 `_print` 一樣），畫完自動放開。

### 兩個 task

`main.rs`，放在 `main` 外面：

```rust
fn spinner_task() -> ! {
    let frames = ['|', '/', '-', '\\'];
    let mut i = 0;
    loop {
        console::with_fb(|fb| {
            let x = fb.width() - 64;
            font::draw_char(fb, x, 40, frames[i % 4], 4, framebuffer::YELLOW, Some(framebuffer::BLUE));
        });
        i += 1;
        task::sleep_ticks(10);
    }
}

fn clock_task() -> ! {
    loop {
        let seconds = interrupts::ticks() / 100;
        let text = alloc::format!("{:02}:{:02}", seconds / 60, seconds % 60);
        console::with_fb(|fb| {
            let x = fb.width() - 64 - 6 * 8 * 3;
            font::draw_str(fb, x, 44, &text, 3, framebuffer::WHITE, Some(framebuffer::BLUE));
        });
        task::sleep_ticks(100);
    }
}
```

每個 task 都寫得像「整台電腦只有我在跑」：畫一下、等一下、再畫一下。輪流的事交給 `sleep_ticks`。

- **轉圈圈**：4 張圖 `| / - \` 輪流畫在藍色橫帶的右上角，放大 4 倍，每 10 tick（0.1 秒）換一張。背景給藍色，新的字會蓋掉舊的字。
- **時鐘**：開機到現在幾秒，用 `format!` 排成「分:秒」，放大 3 倍畫在轉圈圈左邊。`6 * 8 * 3` 是「5 個字加一格空白，每個字 8 點寬，放大 3 倍」，每 100 tick（1 秒）更新一次。

`main` 裡，`let mut kb = ...` 前面（`task::init();` 整個 `main` 只能有這一個）：

```rust
task::init();
task::spawn("spinner", spinner_task);
task::spawn("clock", clock_task);
kprintln!("tasks: {:?}", task::names());
```

最後，讀鍵盤的主迴圈也要讓出 CPU。在 `hlt()` 前面加一行：

```rust
task::yield_now();
x86_64::instructions::hlt();
```

跑起來：轉圈圈在轉、時鐘在走，**同時**還能打字。下面的 `hello bluebolt` 是開機後直接用鍵盤打的：

![BlueBolt OS 的開機畫面：藍色橫帶右上角有時鐘 00:31 和黃色的轉圈圈，下方列出 tasks: main、spinner、clock，最後一行是用鍵盤打的 hello bluebolt](/images/posts/logs/bluebolt-os-05/05-tasks.webp)

**演練**：

- 再加一個 task，每 0.5 秒在畫面某處換一個顏色的方塊。
- 拿掉主迴圈的 `task::yield_now()`，會發生什麼事？為什麼？

## 七、合作式 vs 搶先式

我們做的是**合作式（cooperative）** 排程：每個 task 要**自己**呼叫 `yield_now`。只要有一個 task 寫了 `loop {}` 又不讓，其他人就永遠輪不到。

現在的 Windows、Linux 用的是**搶先式（preemptive）**：計時器中斷一來，不管 task 願不願意，都直接換人。這樣比較難，因為 task 可能停在任何一行，所有暫存器都要存，鎖也更容易出問題。第八堂會做。

> Rust 的 `async`／`await` 也是合作式：每個 `.await` 就是一個「可以讓」的地方，而且不用每個 task 一個堆疊。

**延伸挑戰**：讓 task 可以結束。寫一個 `exit()`，把自己從 `tasks` 拿掉再切走。（小心：不能在自己的堆疊上釋放自己的堆疊！）

## 小複習

1. 一個 task「做到哪裡」只有**堆疊**和**暫存器**：堆疊各自一塊，改 `rsp` 就換過去；暫存器存在自己的堆疊上。
2. `ret` 只看堆疊上那一格寫什麼，所以換掉堆疊，`ret` 就跳到另一個 task。
3. `bluebolt_switch` 只存 `rbx`、`rbp`、`r12`～`r15`：其他暫存器照 System V 呼叫慣例，呼叫的人自己會存。
4. 新的 task 沒跑過，要替它擺好 12 格的假堆疊：6 個 0、`entry`、假的返回位址，再加 4 格 Win64 的 shadow space；`top` 要對齊 16。
5. `Task` 包在 `Box` 裡，`Vec` 變長時才不會搬動 `rsp` 的位址；堆疊用 `Box<[u8]>`，一直跟著 task 活著。
6. `yield_now` 是 round-robin，**切換前一定要先放開鎖**。
7. 合作式排程要每個 task 自己讓；不讓的 task 會讓大家都卡住，搶先式（第八堂）才不怕。

## 下一堂預告：shell

現在可以打字了，可是打的字只是印在畫面上。下一堂做 **shell**：打指令、執行指令，跟作業系統對話，BlueBolt OS 終於有「操作介面」了。
