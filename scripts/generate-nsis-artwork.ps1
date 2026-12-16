Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$iconsDir = Join-Path $repoRoot 'src-tauri\icons'
$logoPath = Join-Path $iconsDir '128x128.png'

if (-not (Test-Path $logoPath)) {
    throw "Missing logo source image at $logoPath"
}

$logoImg = [System.Drawing.Image]::FromFile($logoPath)

function New-GradientBrush($rect, $topColor, $bottomColor) {
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        $rect,
        $topColor,
        $bottomColor,
        [System.Drawing.Drawing2D.LinearGradientMode]::Vertical
    )
    return $brush
}

function Draw-RadialGlow($g, $cx, $cy, $radius, $color) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse($cx - $radius, $cy - $radius, $radius * 2, $radius * 2)
    $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
    $pgb.CenterColor = $color
    $pgb.SurroundColors = @([System.Drawing.Color]::FromArgb(0, $color.R, $color.G, $color.B))
    $g.FillPath($pgb, $path)
    $pgb.Dispose()
    $path.Dispose()
}

function Save-Bmp24($bmp, $outPath) {
    $rect = New-Object System.Drawing.Rectangle(0, 0, $bmp.Width, $bmp.Height)
    $bmp24 = $bmp.Clone($rect, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $bmp24.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Bmp)
    $bmp24.Dispose()
}

# 1. nsis-sidebar.bmp (164 x 314)
$sideW = 164
$sideH = 314
$sideBmp = New-Object System.Drawing.Bitmap($sideW, $sideH, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($sideBmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

$sideRect = New-Object System.Drawing.Rectangle(0, 0, $sideW, $sideH)
$bgBrush = New-GradientBrush $sideRect ([System.Drawing.Color]::FromArgb(255, 5, 11, 20)) ([System.Drawing.Color]::FromArgb(255, 12, 26, 48))
$g.FillRectangle($bgBrush, $sideRect)
$bgBrush.Dispose()

# Sky-blue subtle radial glow behind emblem and lower edge
Draw-RadialGlow $g 82 82 78 ([System.Drawing.Color]::FromArgb(72, 56, 189, 248))
Draw-RadialGlow $g 82 285 65 ([System.Drawing.Color]::FromArgb(28, 56, 189, 248))

# Subtle right border hairline
$borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 30, 58, 95), 1)
$g.DrawLine($borderPen, $sideW - 1, 0, $sideW - 1, $sideH)
$borderPen.Dispose()

# Centered GrindBoard emblem
$iconSize = 68
$iconX = [int](($sideW - $iconSize) / 2)
$iconY = 44
$g.DrawImage($logoImg, $iconX, $iconY, $iconSize, $iconSize)

# Centered title strings
$sfCenter = New-Object System.Drawing.StringFormat
$sfCenter.Alignment = [System.Drawing.StringAlignment]::Center

$fontTitle = New-Object System.Drawing.Font('Segoe UI', 13.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
$whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
$g.DrawString('GrindBoard', $fontTitle, $whiteBrush, [float]($sideW / 2), 126, $sfCenter)
$fontTitle.Dispose()

$fontSub = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
$skyBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 56, 189, 248))
$g.DrawString('WALLPAPER', $fontSub, $skyBrush, [float]($sideW / 2), 151, $sfCenter)
$fontSub.Dispose()

# Accent divider
$divPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(130, 56, 189, 248), 1)
$g.DrawLine($divPen, 42, 180, $sideW - 42, 180)
$divPen.Dispose()

# Minimal tagline
$fontTag = New-Object System.Drawing.Font('Segoe UI', 7.5, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Point)
$mutedBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 148, 163, 184))
$g.DrawString('Focus  ·  Desktop  ·  Flow', $fontTag, $mutedBrush, [float]($sideW / 2), 192, $sfCenter)
$fontTag.Dispose()

# Attribution at bottom
$fontAttr = New-Object System.Drawing.Font('Segoe UI', 7.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
$attrBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 125, 211, 252))
$g.DrawString('by @anandgonaboyina', $fontAttr, $attrBrush, [float]($sideW / 2), 282, $sfCenter)
$fontAttr.Dispose()

$whiteBrush.Dispose()
$skyBrush.Dispose()
$mutedBrush.Dispose()
$attrBrush.Dispose()
$sfCenter.Dispose()
$g.Dispose()

$sidebarOut = Join-Path $iconsDir 'nsis-sidebar.bmp'
Save-Bmp24 $sideBmp $sidebarOut
$sideBmp.Dispose()

# 2. nsis-header.bmp (150 x 57)
$hdrW = 150
$hdrH = 57
$hdrBmp = New-Object System.Drawing.Bitmap($hdrW, $hdrH, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$gh = [System.Drawing.Graphics]::FromImage($hdrBmp)
$gh.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$gh.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$gh.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

$hdrRect = New-Object System.Drawing.Rectangle(0, 0, $hdrW, $hdrH)
$hBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $hdrRect,
    [System.Drawing.Color]::FromArgb(255, 5, 11, 20),
    [System.Drawing.Color]::FromArgb(255, 12, 26, 48),
    [System.Drawing.Drawing2D.LinearGradientMode]::Horizontal
)
$gh.FillRectangle($hBrush, $hdrRect)
$hBrush.Dispose()

Draw-RadialGlow $gh 28 28 38 ([System.Drawing.Color]::FromArgb(70, 56, 189, 248))

# Bottom hairline accent on header image
$hdrBorderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 56, 189, 248), 1)
$gh.DrawLine($hdrBorderPen, 0, $hdrH - 1, $hdrW, $hdrH - 1)
$hdrBorderPen.Dispose()

$gh.DrawImage($logoImg, 12, 12, 32, 32)

$fontH1 = New-Object System.Drawing.Font('Segoe UI', 9.0, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
$hWhite = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
$gh.DrawString('GrindBoard', $fontH1, $hWhite, 50, 12)
$fontH1.Dispose()

$fontH2 = New-Object System.Drawing.Font('Segoe UI', 7.2, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Point)
$hSky = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 56, 189, 248))
$gh.DrawString('Wallpaper', $fontH2, $hSky, 51, 29)
$fontH2.Dispose()

$hWhite.Dispose()
$hSky.Dispose()
$gh.Dispose()

$headerOut = Join-Path $iconsDir 'nsis-header.bmp'
Save-Bmp24 $hdrBmp $headerOut
$hdrBmp.Dispose()
$logoImg.Dispose()

Write-Output "Generated $sidebarOut and $headerOut"
