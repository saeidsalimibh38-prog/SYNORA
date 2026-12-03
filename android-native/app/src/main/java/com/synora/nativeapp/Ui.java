package com.synora.nativeapp;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;

/** Shared SYNORA design system: soft Persian font, gradient glass surfaces, vector icons. */
final class Ui {
    private Ui() {}

    static final int BG = 0xFF050B1F;
    static final int PANEL = 0xFF0E1536;
    static final int PANEL_HI = 0xFF161E4A;
    static final int STROKE = 0xFF2D3A86;
    static final int TEXT = 0xFFEEF2FF;
    static final int MUTED = 0xFF9AA6D6;
    static final int CYAN = 0xFF4CC9FF;
    static final int VIOLET = 0xFF8B5CF6;
    static final int VIOLET_DEEP = 0xFF6D3BEA;
    static final int BLUE = 0xFF3B82F6;

    private static Typeface regular, bold;

    static Typeface regular(Context c) { init(c); return regular; }
    static Typeface bold(Context c) { init(c); return bold; }

    private static void init(Context c) {
        if (regular != null) return;
        Typeface base;
        try { base = Typeface.createFromAsset(c.getAssets(), "fonts/Vazirmatn.ttf"); }
        catch (Exception e) { base = Typeface.create("sans-serif", Typeface.NORMAL); }
        regular = base;
        Typeface b = null;
        if (android.os.Build.VERSION.SDK_INT >= 26) {
            try {
                b = new Typeface.Builder(c.getAssets(), "fonts/Vazirmatn.ttf").setFontVariationSettings("'wght' 700").build();
            } catch (Exception ignored) { }
        }
        bold = b != null ? b : Typeface.create(base, Typeface.BOLD);
    }

    static int dp(Context c, float v) { return (int) (v * c.getResources().getDisplayMetrics().density + .5f); }

    static GradientDrawable fill(Context c, int color, int strokeColor, float radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(c, radiusDp));
        if (strokeColor != 0) d.setStroke(dp(c, 1), strokeColor);
        return d;
    }

    static GradientDrawable gradient(Context c, int from, int to, int strokeColor, float radiusDp) {
        GradientDrawable d = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{from, to});
        d.setCornerRadius(dp(c, radiusDp));
        if (strokeColor != 0) d.setStroke(dp(c, 1), strokeColor);
        return d;
    }

    static GradientDrawable circle(int from, int to) {
        GradientDrawable d = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{from, to});
        d.setShape(GradientDrawable.OVAL);
        return d;
    }

    /** Wraps a background with a soft ripple so every button gives touch feedback. */
    static Drawable ripple(Drawable bg) {
        if (android.os.Build.VERSION.SDK_INT >= 21) {
            return new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), bg, null);
        }
        return bg;
    }

    static ImageView icon(Context c, int res, int tint, float sizeDp) {
        ImageView v = new ImageView(c);
        v.setImageResource(res);
        v.setColorFilter(tint);
        v.setScaleType(ImageView.ScaleType.FIT_CENTER);
        v.setLayoutParams(new LinearLayout.LayoutParams(dp(c, sizeDp), dp(c, sizeDp)));
        return v;
    }

    /** Round glass icon button (header, model row). */
    static FrameLayout glassIconButton(Context c, int res, int tint, float sizeDp, float iconDp, float radiusDp) {
        FrameLayout f = new FrameLayout(c);
        f.setBackground(ripple(gradient(c, 0xFF1B2360, 0xFF10173F, 0xFF3A47A8, radiusDp)));
        ImageView i = new ImageView(c);
        i.setImageResource(res);
        i.setColorFilter(tint);
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(dp(c, iconDp), dp(c, iconDp), Gravity.CENTER);
        f.addView(i, p);
        f.setClickable(true);
        f.setFocusable(true);
        f.setLayoutParams(new LinearLayout.LayoutParams(dp(c, sizeDp), dp(c, sizeDp)));
        return f;
    }

    /** Button that shows a vector icon in its idle state and text for status messages. */
    static final class IconSendButton extends Button {
        private final int iconRes;
        private final int idleSizeDp;
        private final int iconDp;

        IconSendButton(Context c, int iconRes, int idleSizeDp, int iconDp) {
            super(c);
            this.iconRes = iconRes;
            this.idleSizeDp = idleSizeDp;
            this.iconDp = iconDp;
            setAllCaps(false);
            setTypeface(Ui.bold(c));
            setTextSize(12);
            setTextColor(Color.WHITE);
            setMinWidth(0);
            setMinimumWidth(0);
            setMinHeight(0);
            setMinimumHeight(0);
            setStateListAnimator(null);
            setText("");
        }

        @Override public void setText(CharSequence t, BufferType type) {
            if (iconRes == 0) { super.setText(t, type); return; } // called by super constructor
            boolean idle = t == null || t.length() == 0 || "↑".contentEquals(t) || "➤".contentEquals(t);
            Context c = getContext();
            if (idle) {
                super.setText("", type);
                GradientDrawable g = circle(0xFF8B5CF6, 0xFF5B34E0);
                Drawable ic = c.getResources().getDrawable(iconRes).mutate();
                ic.setTint(Color.WHITE);
                LayerDrawable layers = new LayerDrawable(new Drawable[]{g, ic});
                int inset = dp(c, (idleSizeDp - iconDp) / 2f);
                layers.setLayerInset(1, inset, inset, inset, inset);
                setBackground(ripple(layers));
                setPadding(0, 0, 0, 0);
                setMinWidth(dp(c, idleSizeDp));
                setMinimumWidth(dp(c, idleSizeDp));
            } else {
                super.setText(t, type);
                setBackground(ripple(gradient(c, 0xFF8B5CF6, 0xFF5B34E0, 0, idleSizeDp / 2f)));
                setPadding(dp(c, 16), 0, dp(c, 16), 0);
                setMinWidth(dp(c, idleSizeDp));
                setMinimumWidth(dp(c, idleSizeDp));
            }
        }
    }
}
