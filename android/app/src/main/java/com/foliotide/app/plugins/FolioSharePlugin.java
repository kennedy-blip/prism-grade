package com.foliotide.app.plugins;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * FolioSharePlugin — share cards and EPUB open-with import for FolioTide.
 *
 * Behaviors:
 * - shareCard({ base64, filename, title, text }): writes a PNG to cache share dir,
 *   exposes it via FileProvider, and launches ACTION_SEND with image/png + grant read permission.
 * - getPendingImport(): returns any pending EPUB import captured from the launch/send intent.
 * - handleIntent (internal): listens for ACTION_VIEW and ACTION_SEND with epub mime/content
 *   and emits "importEpub" { name, base64 } (and stores as pending for cold start).
 *
 * Manifest requirements (see AndroidManifest.xml / file_paths.xml in this repo):
 * - FileProvider authority "${applicationId}.fileprovider" pointing at cache-path "shared/".
 * - Intent filters for ACTION_VIEW (application/epub+zip, application/octet-stream, .epub path)
 *   and ACTION_SEND (application/epub+zip).
 */
@CapacitorPlugin(name = "FolioShare")
public class FolioSharePlugin extends Plugin {

    private JSObject pendingImport = null;

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleImportIntent(intent);
    }

    @Override
    public void load() {
        super.load();
        // Cold-start: capture any import intent.
        Intent intent = getActivity() != null ? getActivity().getIntent() : null;
        if (intent != null) {
            handleImportIntent(intent);
        }
    }

    private void handleImportIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (action == null) return;

        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri == null) {
                // Some apps send as data
                uri = intent.getData();
            }
        } else {
            return;
        }
        if (uri == null) return;

        try {
            byte[] bytes = readUriBytes(uri);
            if (bytes == null || bytes.length == 0) return;
            String name = resolveDisplayName(uri);
            if (name == null || name.trim().isEmpty()) name = "imported-book.epub";
            // Ensure .epub extension where possible
            if (!name.toLowerCase().endsWith(".epub")) {
                // but don't mangle if it's clearly an epub by content/type
                String mime = getContext().getContentResolver().getType(uri);
                if ("application/epub+zip".equalsIgnoreCase(mime) || name.indexOf('.') < 0) {
                    name = name + ".epub";
                }
            }

            String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
            JSObject payload = new JSObject();
            payload.put("name", name);
            payload.put("base64", base64);
            payload.put("size", bytes.length);

            pendingImport = payload;
            notifyListeners("importEpub", payload);

            // Clear the intent action/data so we don't re-import on config changes.
            try {
                intent.setData(null);
                intent.removeExtra(Intent.EXTRA_STREAM);
                intent.setAction(null);
            } catch (Exception ignored) {}
        } catch (Exception e) {
            JSObject err = new JSObject();
            err.put("error", e.getMessage());
            notifyListeners("importEpubError", err);
        }
    }

    private byte[] readUriBytes(Uri uri) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        InputStream in = resolver.openInputStream(uri);
        if (in == null) return null;
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) {
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        } finally {
            try { in.close(); } catch (Exception ignored) {}
        }
    }

    private String resolveDisplayName(Uri uri) {
        try {
            Cursor cursor = getContext().getContentResolver()
                    .query(uri, null, null, null, null);
            if (cursor != null) {
                try {
                    int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIndex >= 0 && cursor.moveToFirst()) {
                        return cursor.getString(nameIndex);
                    }
                } finally {
                    cursor.close();
                }
            }
        } catch (Exception ignored) {}
        try {
            String last = uri.getLastPathSegment();
            if (last != null && !last.trim().isEmpty()) return last;
        } catch (Exception ignored) {}
        return "imported-book.epub";
    }

    @PluginMethod
    public void getPendingImport(PluginCall call) {
        JSObject ret = new JSObject();
        if (pendingImport != null) {
            ret.put("name", pendingImport.getString("name"));
            ret.put("base64", pendingImport.getString("base64"));
            ret.put("size", pendingImport.getInteger("size"));
            ret.put("hasPending", true);
            pendingImport = null; // consume
        } else {
            ret.put("hasPending", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void shareCard(PluginCall call) {
        String base64 = call.getString("base64");
        String filename = call.getString("filename", "foliotide-quote.png");
        String title = call.getString("title", "Share quote");
        String text = call.getString("text", "");

        if (base64 == null || base64.trim().isEmpty()) {
            call.reject("Missing 'base64' PNG data");
            return;
        }

        try {
            // Strip data URL prefix if present.
            String raw = base64;
            int comma = raw.indexOf(',');
            if (raw.startsWith("data:") && comma >= 0) {
                raw = raw.substring(comma + 1);
            }
            byte[] bytes = Base64.decode(raw, Base64.DEFAULT);

            // Write to cache shared dir.
            File shareDir = new File(getContext().getCacheDir(), "shared");
            if (!shareDir.exists()) shareDir.mkdirs();
            // Sanitize filename
            String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
            if (!safeName.toLowerCase().endsWith(".png")) safeName = safeName + ".png";
            File outFile = new File(shareDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(bytes);
                fos.flush();
            }

            String authority = getContext().getPackageName() + ".fileprovider";
            Uri uri = FileProvider.getUriForFile(getContext(), authority, outFile);

            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("image/png");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            if (title != null && !title.isEmpty()) send.putExtra(Intent.EXTRA_TITLE, title);
            if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(send, title != null ? title : "Share quote");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("filename", safeName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("shareCard failed: " + e.getMessage(), e);
        }
    }
}
