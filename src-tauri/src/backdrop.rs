// Sample only the immediate surroundings. Never expose a screen-reading
// coordinate parameter or pixel data to the webview.
#[tauri::command]
pub async fn ambient_light(window: tauri::WebviewWindow) -> Option<u8> {
    let monitor = window.current_monitor().ok()??;
    let p = window.outer_position().ok()?;
    let s = window.outer_size().ok()?;
    let m = monitor.position();
    let w = monitor.size().width as i32;
    let h = monitor.size().height as i32;
    let right = p.x + s.width as i32 / 2 > m.x + w / 2;
    let gap = (5. * monitor.scale_factor()).ceil() as i32;
    let x = if right {
        p.x - gap
    } else {
        p.x + s.width as i32 + gap
    };
    let mut points = Vec::new();
    for i in 1..=5 {
        points.push((x, p.y + s.height as i32 * i / 6));
    }
    for i in [1, 3] {
        let px = p.x + s.width as i32 * i / 4;
        points.extend([(px, p.y - gap), (px, p.y + s.height as i32 + gap)]);
    }
    points.retain(|&(x, y)| (m.x..m.x + w).contains(&x) && (m.y..m.y + h).contains(&y));
    let mut values = sample(&points, monitor.scale_factor());
    values.sort_unstable();
    values.get(values.len() / 2).copied()
}

fn brightness(r: u8, g: u8, b: u8) -> u8 {
    ((54 * r as u32 + 183 * g as u32 + 19 * b as u32) >> 8) as u8
}

#[cfg(windows)]
fn sample(points: &[(i32, i32)], _: f64) -> Vec<u8> {
    use windows_sys::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};
    let mut values = Vec::with_capacity(points.len());
    unsafe {
        let dc = GetDC(std::ptr::null_mut());
        if dc.is_null() {
            return values;
        }
        for &(x, y) in points {
            let c = GetPixel(dc, x, y);
            if c != u32::MAX {
                values.push(brightness(c as u8, (c >> 8) as u8, (c >> 16) as u8));
            }
        }
        ReleaseDC(std::ptr::null_mut(), dc);
    }
    values
}

#[cfg(target_os = "macos")]
fn sample(points: &[(i32, i32)], scale: f64) -> Vec<u8> {
    use std::ffi::c_void;
    type Ref = *mut c_void;
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGWindowListCreateImage(rect: Rect, options: u32, window: u32, flags: u32) -> Ref;
        fn CGColorSpaceCreateDeviceRGB() -> Ref;
        fn CGBitmapContextCreate(
            data: Ref,
            w: usize,
            h: usize,
            bits: usize,
            stride: usize,
            space: Ref,
            flags: u32,
        ) -> Ref;
        fn CGContextDrawImage(context: Ref, rect: Rect, image: Ref);
        fn CGImageRelease(image: Ref);
        fn CGContextRelease(context: Ref);
        fn CGColorSpaceRelease(space: Ref);
    }
    unsafe {
        if !CGPreflightScreenCaptureAccess() || points.is_empty() {
            return vec![];
        }
        let mut pixel = [0u8; 4];
        let space = CGColorSpaceCreateDeviceRGB();
        if space.is_null() {
            return vec![];
        }
        let ctx = CGBitmapContextCreate(pixel.as_mut_ptr().cast(), 1, 1, 8, 4, space, 0x4001);
        CGColorSpaceRelease(space);
        if ctx.is_null() {
            return vec![];
        }
        let unit = Rect {
            x: 0.,
            y: 0.,
            width: 1.,
            height: 1.,
        };
        let mut values = vec![];
        for &(x, y) in points.iter().take(5).step_by(2) {
            let rect = Rect {
                x: x as f64 / scale,
                y: y as f64 / scale,
                ..unit
            };
            let image = CGWindowListCreateImage(rect, 1, 0, 0);
            if !image.is_null() {
                CGContextDrawImage(ctx, unit, image);
                CGImageRelease(image);
                if pixel[3] > 0 {
                    values.push(brightness(pixel[0], pixel[1], pixel[2]));
                }
            }
        }
        CGContextRelease(ctx);
        values
    }
}
