using System;
using System.Windows;
using System.Windows.Controls;
using DayTrace.Desktop.ViewModels;

namespace DayTrace.Desktop.Views;

public sealed class TimelinePanel : Panel
{
    protected override Size MeasureOverride(Size availableSize)
    {
        foreach (UIElement child in InternalChildren)
            child.Measure(availableSize);

        return new Size(0, 28);
    }

    protected override Size ArrangeOverride(Size finalSize)
    {
        foreach (FrameworkElement child in InternalChildren)
        {
            if (child.DataContext is TimelineSegment segment)
            {
                double offset = segment.Offset * finalSize.Width;
                double length = Math.Max(0, segment.Length * finalSize.Width);
                child.Arrange(new Rect(offset, 0, length, finalSize.Height));
            }
        }

        return finalSize;
    }
}
