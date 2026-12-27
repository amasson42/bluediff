//! Functions called by the web worker. Buffers are owned by whoever holds the pointer.

/// Reserves `len` bytes for the file. Give the pointer back to `bluediff_read`.
#[unsafe(no_mangle)]
pub extern "C" fn bluediff_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// Reads the file and frees its buffer. Returns a buffer that starts with the JSON length (u32, little endian).
///
/// # Safety
/// `ptr` and `len` must come from one call to `bluediff_alloc`, and be used once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bluediff_read(ptr: *mut u8, len: usize) -> *mut u8 {
    let data = unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) }.into_vec();
    let json = crate::read_json(data);
    let mut out = Vec::with_capacity(json.len() + 4);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    Box::into_raw(out.into_boxed_slice()) as *mut u8
}

/// Frees a buffer returned by `bluediff_read`.
///
/// # Safety
/// `ptr` must come from `bluediff_read`, and be freed once.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bluediff_free(ptr: *mut u8) {
    unsafe {
        let len = u32::from_le_bytes(*(ptr as *const [u8; 4])) as usize + 4;
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }
}
